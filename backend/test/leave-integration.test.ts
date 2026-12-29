import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import type { LeaveStatus, Role } from '../src/generated/prisma/client';
import { addDays, startOfTodayUtc, weekOf } from '../src/lib/dates';
import { authHeader, createProject, createUser, resetDatabase } from './helpers';

// Leave meets tasks and the dashboard:
//  - a WARNING when a task's assignee is on leave before its due date
//  - GET /users/:id/availability (approved leave DATES only)
//  - "Out this week" on the dashboard

const app = createApp();

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

type U = { id: number; role: Role };
const auth = (user: U) => ({ Authorization: authHeader(user) });
const iso = (d: Date) => d.toISOString().slice(0, 10);
const today = startOfTodayUtc();

async function seed() {
  const maya = await createUser({ name: 'Maya Manager', email: 'maya@teamflow.example', role: 'MANAGER' });
  const leo = await createUser({ name: 'Leo Dev', email: 'leo@teamflow.example' });
  const priya = await createUser({ name: 'Priya Dev', email: 'priya@teamflow.example' });
  const project = await createProject([
    { userId: maya.id, projectRole: 'OWNER' },
    { userId: leo.id, projectRole: 'MEMBER' },
    { userId: priya.id, projectRole: 'MEMBER' },
  ]);
  const vacation = await prisma.leaveType.create({ data: { name: 'Vacation', yearlyAllowance: 20 } });
  const sick = await prisma.leaveType.create({ data: { name: 'Sick leave', yearlyAllowance: 10 } });
  const leave = (userId: number, from: Date, to: Date, status: LeaveStatus = 'APPROVED', leaveTypeId = vacation.id) =>
    prisma.leaveRequest.create({ data: { userId, leaveTypeId, startDate: from, endDate: to, days: 1, status, reason: 'private reason' } });
  return { maya, leo, priya, project, vacation, sick, leave };
}

describe('task assignment warning', () => {
  it('warns (but still saves) when the assignee is on leave before the due date', async () => {
    const { maya, leo, project, leave } = await seed();
    await leave(leo.id, addDays(today, 3), addDays(today, 5));

    const res = await request(app)
      .post(`/api/v1/projects/${project.id}/tasks`)
      .set(auth(maya))
      .send({ title: 'Ship it', assigneeId: leo.id, dueDate: iso(addDays(today, 10)) });

    expect(res.status).toBe(201); // saved anyway: a warning, not an error
    expect(res.body.warnings).toEqual([
      {
        code: 'ASSIGNEE_ON_LEAVE',
        message: 'Leo Dev is on leave before this task is due',
        leave: [{ startDate: addDays(today, 3).toISOString(), endDate: addDays(today, 5).toISOString() }],
      },
    ]);
  });

  it('does not warn for leave after the due date, pending leave, or tasks without a due date', async () => {
    const { maya, leo, project, leave } = await seed();
    await leave(leo.id, addDays(today, 20), addDays(today, 22)); // after the due date
    await leave(leo.id, addDays(today, 2), addDays(today, 2), 'PENDING');
    const create = (body: object) => request(app).post(`/api/v1/projects/${project.id}/tasks`).set(auth(maya)).send(body);

    expect((await create({ title: 'A', assigneeId: leo.id, dueDate: iso(addDays(today, 10)) })).body.warnings).toEqual([]);
    expect((await create({ title: 'B', assigneeId: leo.id })).body.warnings).toEqual([]);
  });

  it('warns on PATCH when the assignee or due date changes, not on other edits', async () => {
    const { maya, leo, priya, project, leave } = await seed();
    await leave(leo.id, today, addDays(today, 1));
    const task = await prisma.task.create({
      data: { projectId: project.id, reporterId: maya.id, title: 'T', position: 1, assigneeId: priya.id, dueDate: addDays(today, 7) },
    });
    const patch = (body: object) => request(app).patch(`/api/v1/tasks/${task.id}`).set(auth(maya)).send(body);

    expect((await patch({ assigneeId: leo.id })).body.warnings).toHaveLength(1);
    expect((await patch({ title: 'Renamed' })).body.warnings).toEqual([]); // assignment untouched
    expect((await patch({ dueDate: iso(addDays(today, 8)) })).body.warnings).toHaveLength(1);
  });
});

describe('GET /api/v1/users/:id/availability', () => {
  it('returns approved leave dates in the window, never the type or reason', async () => {
    const { priya, leo, leave, sick } = await seed();
    await leave(leo.id, addDays(today, 3), addDays(today, 4), 'APPROVED', sick.id);
    await leave(leo.id, addDays(today, 6), addDays(today, 6), 'PENDING');
    await leave(leo.id, addDays(today, 60), addDays(today, 61)); // outside the default 30 days

    const res = await request(app).get(`/api/v1/users/${leo.id}/availability`).set(auth(priya));
    expect(res.status).toBe(200);
    expect(res.body.leave).toEqual([{ startDate: addDays(today, 3).toISOString(), endDate: addDays(today, 4).toISOString() }]);
    expect(JSON.stringify(res.body)).not.toMatch(/Sick|private reason/);

    const wide = await request(app)
      .get(`/api/v1/users/${leo.id}/availability?from=${iso(today)}&to=${iso(addDays(today, 90))}`)
      .set(auth(priya));
    expect(wide.body.leave).toHaveLength(2);
  });

  it('validates the window and answers 404/401', async () => {
    const { priya, leo } = await seed();
    const get = (q: string) => request(app).get(`/api/v1/users/${leo.id}/availability${q}`).set(auth(priya));
    expect((await get('?from=2030-03-10&to=2030-03-01')).status).toBe(400);
    expect((await get('?from=2030-01-01&to=2031-06-01')).body.error.code).toBe('RANGE_TOO_LONG');
    expect((await request(app).get('/api/v1/users/999999/availability').set(auth(priya))).status).toBe(404);
    expect((await request(app).get(`/api/v1/users/${leo.id}/availability`)).status).toBe(401);
  });
});

describe('dashboard: out this week', () => {
  it('lists approved leave overlapping this Monday..Sunday, without the leave type', async () => {
    const { maya, leo, priya, leave, sick } = await seed();
    const week = weekOf(new Date());
    await leave(leo.id, week.start, week.start, 'APPROVED', sick.id); // Monday this week
    await leave(priya.id, addDays(week.start, 4), addDays(week.start, 9)); // Friday -> next week: overlaps
    await leave(maya.id, addDays(week.start, 2), addDays(week.start, 2), 'PENDING'); // not approved
    await leave(maya.id, addDays(week.end, 1), addDays(week.end, 3)); // next week only

    const res = await request(app).get('/api/v1/dashboard').set(auth(maya));
    expect(res.body.week).toEqual({ start: week.start.toISOString(), end: week.end.toISOString() });
    expect(res.body.outThisWeek.map((o: { user: { name: string } }) => o.user.name)).toEqual(['Leo Dev', 'Priya Dev']);
    expect(res.body.outThisWeek[0]).toEqual({
      startDate: week.start.toISOString(),
      endDate: week.start.toISOString(),
      user: { id: leo.id, name: 'Leo Dev', avatarUrl: null },
    });
  });
});

describe('weekOf', () => {
  it('returns Monday..Sunday for any day of the week (UTC)', () => {
    // 2030-03-04 is a Monday
    for (const day of ['2030-03-04', '2030-03-06', '2030-03-10']) {
      const w = weekOf(new Date(`${day}T15:00:00Z`));
      expect([iso(w.start), iso(w.end)]).toEqual(['2030-03-04', '2030-03-10']);
    }
  });
});
