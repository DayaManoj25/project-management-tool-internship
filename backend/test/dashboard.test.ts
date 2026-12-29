import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import type { Prisma, Role, TaskStatus } from '../src/generated/prisma/client';
import { startOfTodayUtc } from '../src/modules/dashboard/dashboard.service';
import { authHeader, createUser, resetDatabase } from './helpers';

// INTEGRATION tests for GET /api/v1/dashboard: correct numbers, and ONLY from
// projects the user may see (active, member; admins all active).

const app = createApp();

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

const DAY = 24 * 60 * 60 * 1000;
const today = startOfTodayUtc();
const daysFromToday = (n: number) => new Date(today.getTime() + n * DAY);

const getDashboard = (user: { id: number; role: Role }) =>
  request(app).get('/api/v1/dashboard').set('Authorization', authHeader(user));

// "Website" (Leo + Maya), "Mobile" (Maya only), "Old" (archived, Leo + Maya)
async function seedWorld() {
  const admin = await createUser({ email: 'admin@teamflow.example', role: 'ADMIN' });
  const maya = await createUser({ email: 'maya@teamflow.example', role: 'MANAGER' });
  const leo = await createUser({ email: 'leo@teamflow.example' });
  const zara = await createUser({ email: 'zara@teamflow.example' });
  const workspace = await prisma.workspace.create({ data: { name: 'Engineering', ownerId: maya.id } });
  const project = (name: string, memberIds: number[], status: 'ACTIVE' | 'ARCHIVED' = 'ACTIVE') =>
    prisma.project.create({
      data: {
        name,
        status,
        workspaceId: workspace.id,
        members: { create: memberIds.map((userId, i) => ({ userId, projectRole: i === 0 ? 'OWNER' : 'MEMBER' })) },
      },
    });
  const website = await project('Website', [maya.id, leo.id]);
  const mobile = await project('Mobile', [maya.id]);
  const old = await project('Old', [maya.id, leo.id], 'ARCHIVED');

  let position = 0;
  const task = (projectId: number, status: TaskStatus, extra: Partial<Prisma.TaskUncheckedCreateInput> = {}) =>
    prisma.task.create({ data: { projectId, status, reporterId: maya.id, title: `T${++position}`, position: position * 1000, ...extra } });

  // Website: 4 cards (1 done) + 1 subtask (ignored)
  const parent = await task(website.id, 'TODO', { title: 'Very late', dueDate: daysFromToday(-5), assigneeId: leo.id });
  await task(website.id, 'IN_PROGRESS', { title: 'A bit late', dueDate: daysFromToday(-1), assigneeId: leo.id });
  await task(website.id, 'IN_REVIEW', { dueDate: today }); // due TODAY: not overdue yet
  await task(website.id, 'DONE', { dueDate: daysFromToday(-3), assigneeId: leo.id }); // done: never overdue
  await task(website.id, 'TODO', { parentTaskId: parent.id, dueDate: daysFromToday(-9) }); // subtask: not counted
  // Mobile: 2 cards, both done
  await task(mobile.id, 'DONE');
  await task(mobile.id, 'DONE');
  // Archived project: ignored entirely
  await task(old.id, 'TODO', { dueDate: daysFromToday(-30), assigneeId: leo.id });

  return { admin, maya, leo, zara, website, mobile };
}

describe('GET /api/v1/dashboard', () => {
  it('returns 401 without a token', async () => {
    expect((await request(app).get('/api/v1/dashboard')).status).toBe(401);
  });

  it("counts only the user's active projects and only board cards (no subtasks)", async () => {
    const { leo, website } = await seedWorld();
    const res = await getDashboard(leo);

    expect(res.status).toBe(200);
    expect(res.body.tasksByStatus).toEqual({ TODO: 1, IN_PROGRESS: 1, IN_REVIEW: 1, DONE: 1 });
    expect(res.body.totals).toEqual({ open: 3, done: 1, overdue: 2, myOpen: 2 });
    expect(res.body.projects).toEqual([{ id: website.id, name: 'Website', total: 4, done: 1, percentDone: 25 }]);
  });

  it('lists overdue tasks, most overdue first, excluding done and due-today tasks', async () => {
    const { leo, website } = await seedWorld();
    const res = await getDashboard(leo);

    expect(res.body.overdueTasks.map((t: { title: string }) => t.title)).toEqual(['Very late', 'A bit late']);
    expect(res.body.overdueTasks[0]).toMatchObject({
      status: 'TODO',
      project: { id: website.id, name: 'Website' },
      assignee: { id: leo.id, avatarUrl: null },
    });
    expect(res.body.overdueTasks[0].assignee).not.toHaveProperty('email');
  });

  it('sums every project the user belongs to, with progress per project', async () => {
    const { maya } = await seedWorld();
    const res = await getDashboard(maya);
    expect(res.body.tasksByStatus).toEqual({ TODO: 1, IN_PROGRESS: 1, IN_REVIEW: 1, DONE: 3 });
    expect(res.body.totals).toMatchObject({ open: 3, done: 3, myOpen: 0 });
    expect(res.body.projects.map((p: { name: string; percentDone: number }) => [p.name, p.percentDone])).toEqual([
      ['Mobile', 100],
      ['Website', 25],
    ]);
  });

  it('gives admins all active projects and outsiders all zeros', async () => {
    const { admin, zara } = await seedWorld();
    expect((await getDashboard(admin)).body.projects).toHaveLength(2); // not the archived one

    const empty = await getDashboard(zara);
    expect(empty.body).toEqual({
      tasksByStatus: { TODO: 0, IN_PROGRESS: 0, IN_REVIEW: 0, DONE: 0 },
      totals: { open: 0, done: 0, overdue: 0, myOpen: 0 },
      projects: [],
      overdueTasks: [],
      week: { start: expect.any(String), end: expect.any(String) },
      outThisWeek: [],
    });
  });

  it('shows at most 10 overdue tasks but counts all of them', async () => {
    const { leo, website } = await seedWorld();
    for (let i = 0; i < 12; i++) {
      await prisma.task.create({
        data: { projectId: website.id, reporterId: leo.id, title: `Late ${i}`, position: 90_000 + i, dueDate: daysFromToday(-2) },
      });
    }
    const res = await getDashboard(leo);
    expect(res.body.totals.overdue).toBe(14);
    expect(res.body.overdueTasks).toHaveLength(10);
  });
});

describe('startOfTodayUtc', () => {
  it('is midnight UTC of the current UTC day', () => {
    expect(startOfTodayUtc(new Date('2027-03-10T23:59:00-05:00')).toISOString()).toBe('2027-03-11T00:00:00.000Z');
    expect(startOfTodayUtc(new Date('2027-03-10T08:00:00Z')).toISOString()).toBe('2027-03-10T00:00:00.000Z');
  });
});
