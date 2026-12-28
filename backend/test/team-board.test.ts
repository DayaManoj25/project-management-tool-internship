import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import type { Prisma, Role, TaskStatus } from '../src/generated/prisma/client';
import { startOfTodayUtc } from '../src/modules/dashboard/dashboard.service';
import { authHeader, createUser, resetDatabase } from './helpers';

// INTEGRATION tests for the Team Board (workload counts) and a person's
// task list (filtered by what the VIEWER may see).

const app = createApp();

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

const get = (user: { id: number; role: Role }, url: string) => request(app).get(url).set('Authorization', authHeader(user));
const yesterday = new Date(startOfTodayUtc().getTime() - 24 * 60 * 60 * 1000);

// Team "Engineering": Hana (lead) <- Leo, Priya.
// Projects: "Open" (Hana, Leo), "Secret" (Hana only), "Old" (archived).
async function seed() {
  const admin = await createUser({ email: 'admin@teamflow.example', role: 'ADMIN' });
  const hana = await createUser({ name: 'Hana Lead', email: 'hana@teamflow.example' });
  const leo = await createUser({ name: 'Leo Dev', email: 'leo@teamflow.example' });
  const priya = await createUser({ name: 'Priya Dev', email: 'priya@teamflow.example' });
  const team = await prisma.team.create({
    data: { name: 'Engineering', leadId: hana.id, members: { create: { userId: hana.id, designation: 'Team Lead' } } },
  });
  for (const u of [leo, priya]) {
    await prisma.teamMember.create({ data: { userId: u.id, teamId: team.id, designation: 'Developer', reportsToUserId: hana.id } });
  }
  const workspace = await prisma.workspace.create({ data: { name: 'W', ownerId: hana.id } });
  const project = (name: string, memberIds: number[], status: 'ACTIVE' | 'ARCHIVED' = 'ACTIVE') =>
    prisma.project.create({
      data: { name, status, workspaceId: workspace.id, members: { create: memberIds.map((userId) => ({ userId })) } },
    });
  const open = await project('Open', [hana.id, leo.id]);
  const secret = await project('Secret', [hana.id]);
  const old = await project('Old', [hana.id, leo.id], 'ARCHIVED');

  let n = 0;
  const task = (projectId: number, assigneeId: number, status: TaskStatus, extra: Partial<Prisma.TaskUncheckedCreateInput> = {}) =>
    prisma.task.create({ data: { projectId, assigneeId, status, reporterId: hana.id, title: `T${++n}`, position: n, ...extra } });

  // Leo: 1 todo (overdue), 1 in progress, 1 done in "Open"; 1 in progress in "Secret"
  const parent = await task(open.id, leo.id, 'TODO', { title: 'Overdue todo', dueDate: yesterday });
  await task(open.id, leo.id, 'IN_PROGRESS', { title: 'Visible work' });
  await task(open.id, leo.id, 'DONE', { title: 'Finished', dueDate: yesterday }); // done: never overdue
  await task(secret.id, leo.id, 'IN_PROGRESS', { title: 'Secret work' });
  await task(open.id, leo.id, 'TODO', { title: 'A subtask', parentTaskId: parent.id }); // not counted on the board
  await task(old.id, leo.id, 'TODO', { title: 'Archived work' }); // archived project: ignored
  return { admin, hana, leo, priya, team, secret };
}

describe('GET /api/v1/teams/:id/board', () => {
  it('returns one card per member with designation, manager and workload counts', async () => {
    const { priya, hana, leo, team } = await seed();
    const res = await get(priya, `/api/v1/teams/${team.id}/board`);

    expect(res.status).toBe(200);
    expect(res.body.board.name).toBe('Engineering');
    const leoCard = res.body.board.members.find((m: { user: { id: number } }) => m.user.id === leo.id);
    expect(leoCard).toEqual({
      user: { id: leo.id, name: 'Leo Dev', avatarUrl: null, status: 'AVAILABLE' },
      designation: 'Developer',
      isLead: false,
      reportsTo: { id: hana.id, name: 'Hana Lead', avatarUrl: null },
      // counted across ALL his active projects (numbers only), no subtasks, no archived
      tasks: { assigned: 4, inProgress: 2, done: 1, overdue: 1 },
    });
    const hanaCard = res.body.board.members.find((m: { user: { id: number } }) => m.user.id === hana.id);
    expect(hanaCard).toMatchObject({ isLead: true, reportsTo: null, tasks: { assigned: 0, inProgress: 0, done: 0, overdue: 0 } });
  });

  it('answers 404 for an unknown team and 401 without a token', async () => {
    const { priya, team } = await seed();
    expect((await get(priya, '/api/v1/teams/999999/board')).status).toBe(404);
    expect((await request(app).get(`/api/v1/teams/${team.id}/board`)).status).toBe(401);
  });
});

describe('GET /api/v1/users/:id/tasks', () => {
  const titles = (body: { tasks: { title: string }[] }) => body.tasks.map((t) => t.title);

  it("shows only tasks in projects the viewer is a member of", async () => {
    const { hana, leo, priya } = await seed();
    // Hana is in both active projects: sees everything active, unfinished first
    expect(titles((await get(hana, `/api/v1/users/${leo.id}/tasks`)).body)).toEqual([
      'Overdue todo',
      'A subtask',
      'Visible work',
      'Secret work',
      'Finished',
    ]);
    // Leo himself is not in "Secret": that task's title stays hidden even from him here
    expect(titles((await get(leo, `/api/v1/users/${leo.id}/tasks`)).body)).not.toContain('Secret work');
    // Priya is in no project: nothing
    expect((await get(priya, `/api/v1/users/${leo.id}/tasks`)).body.tasks).toEqual([]);
  });

  it('shows admins every active task, with its project', async () => {
    const { admin, leo, secret } = await seed();
    const res = await get(admin, `/api/v1/users/${leo.id}/tasks`);
    expect(res.body.tasks).toHaveLength(5); // not the archived one
    expect(res.body.tasks.find((t: { title: string }) => t.title === 'Secret work').project).toEqual({ id: secret.id, name: 'Secret' });
  });

  it('answers 404 for an unknown user', async () => {
    const { priya } = await seed();
    expect((await get(priya, '/api/v1/users/999999/tasks')).status).toBe(404);
  });
});
