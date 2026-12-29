import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import { publish, subscribe, type DomainEvents } from '../src/events/bus';
import type { Role } from '../src/generated/prisma/client';
import { moveTask } from '../src/modules/tasks/tasks.service';
import { authHeader, createUser, resetDatabase } from './helpers';

// The activity log (history per project and task) and the event bus.

const app = createApp();

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

type U = { id: number; role: Role };
const as = (user: U) => ({
  get: (url: string) => request(app).get(url).set('Authorization', authHeader(user)),
  post: (url: string, body: object = {}) => request(app).post(url).set('Authorization', authHeader(user)).send(body),
  patch: (url: string, body: object) => request(app).patch(url).set('Authorization', authHeader(user)).send(body),
  delete: (url: string) => request(app).delete(url).set('Authorization', authHeader(user)),
});

// Maya owns workspace + project "Website" (Leo member); Zara is an outsider.
async function seed() {
  const admin = await createUser({ name: 'Ava Admin', email: 'admin@teamflow.example', role: 'ADMIN' });
  const maya = await createUser({ name: 'Maya Manager', email: 'maya@teamflow.example', role: 'MANAGER' });
  const leo = await createUser({ name: 'Leo Dev', email: 'leo@teamflow.example' });
  const zara = await createUser({ name: 'Zara Free', email: 'zara@teamflow.example' });
  const workspace = await prisma.workspace.create({ data: { name: 'Engineering', ownerId: maya.id } });
  const res = await as(maya).post('/api/v1/projects', { workspaceId: workspace.id, name: 'Website' });
  const projectId: number = res.body.project.id;
  await as(maya).post(`/api/v1/projects/${projectId}/members`, { userId: leo.id });
  return { admin, maya, leo, zara, projectId };
}

const actions = (body: { activity: { action: string }[] }) => body.activity.map((a) => a.action);

describe('task history', () => {
  it('records every step of a task, newest first, with "from -> to" details and name snapshots', async () => {
    const { maya, leo, projectId } = await seed();
    const created = await as(maya).post(`/api/v1/projects/${projectId}/tasks`, { title: 'Fix login', priority: 'LOW' });
    const id: number = created.body.task.id;
    await as(maya).patch(`/api/v1/tasks/${id}/position`, { status: 'IN_PROGRESS', afterTaskId: null });
    await as(maya).patch(`/api/v1/tasks/${id}`, { title: 'Fix login bug', priority: 'HIGH', assigneeId: leo.id, dueDate: '2030-03-08' });
    await as(leo).post(`/api/v1/tasks/${id}/comments`, { body: 'On it!' });

    const res = await as(leo).get(`/api/v1/tasks/${id}/activity`);
    expect(res.status).toBe(200);
    expect(actions(res.body)).toEqual(['comment.added', 'task.updated', 'task.moved', 'task.created']);
    const [comment, updated, moved, createdEntry] = res.body.activity;
    expect(createdEntry).toMatchObject({ actor: { id: maya.id, name: 'Maya Manager' }, metadata: { title: 'Fix login', status: 'TODO' } });
    expect(moved.metadata).toEqual({ title: 'Fix login', from: 'TODO', to: 'IN_PROGRESS' });
    expect(updated.metadata).toEqual({
      title: 'Fix login bug',
      changes: {
        title: { from: 'Fix login', to: 'Fix login bug' },
        priority: { from: 'LOW', to: 'HIGH' },
        assignee: { from: null, to: { id: leo.id, name: 'Leo Dev' } },
        dueDate: { from: null, to: '2030-03-08' },
      },
    });
    expect(comment).toMatchObject({ actor: { id: leo.id }, metadata: { taskTitle: 'Fix login bug', excerpt: 'On it!' } });
  });

  it('keeps the history of a deleted task in the project feed', async () => {
    const { maya, projectId } = await seed();
    const id = (await as(maya).post(`/api/v1/projects/${projectId}/tasks`, { title: 'Old idea' })).body.task.id;
    await as(maya).delete(`/api/v1/tasks/${id}`);
    const feed = await as(maya).get(`/api/v1/projects/${projectId}/activity`);
    expect(feed.body.activity[0]).toMatchObject({ action: 'task.deleted', taskId: id, metadata: { title: 'Old idea' } });
  });

  it('does not log no-op edits or reordering inside a column', async () => {
    const { maya, projectId } = await seed();
    const a = (await as(maya).post(`/api/v1/projects/${projectId}/tasks`, { title: 'A' })).body.task.id;
    const b = (await as(maya).post(`/api/v1/projects/${projectId}/tasks`, { title: 'B' })).body.task.id;
    const before = await prisma.activityLog.count();
    await as(maya).patch(`/api/v1/tasks/${a}`, { title: 'A' }); // same value
    await as(maya).patch(`/api/v1/tasks/${b}/position`, { afterTaskId: null }); // same column, new order
    expect(await prisma.activityLog.count()).toBe(before);
  });

  it('writes NOTHING when the change is refused (same transaction)', async () => {
    const { maya, zara, projectId } = await seed();
    const id = (await as(maya).post(`/api/v1/projects/${projectId}/tasks`, { title: 'T' })).body.task.id;
    const before = await prisma.activityLog.count();
    expect((await as(maya).patch(`/api/v1/tasks/${id}`, { assigneeId: zara.id })).status).toBe(400); // not a member
    expect((await as(maya).patch(`/api/v1/tasks/${id}/position`, { afterTaskId: id })).status).toBe(400);
    expect(await prisma.activityLog.count()).toBe(before);
  });
});

describe('history and retries', () => {
  it('a transaction that is retried after a conflict is logged ONCE (5 rounds)', async () => {
    for (let round = 0; round < 5; round++) {
      await resetDatabase();
      const { maya, leo, projectId } = await seed();
      const make = (title: string, status: string) =>
        as(maya)
          .post(`/api/v1/projects/${projectId}/tasks`, { title, status })
          .then((r) => r.body.task.id as number);
      const anchor = await make('Anchor', 'DONE');
      const x = await make('X', 'TODO');
      const y = await make('Y', 'TODO');
      // Both drop into the same gap in DONE at once: Postgres aborts one, it is retried
      const results = await Promise.allSettled([
        moveTask(maya, x, { status: 'DONE', afterTaskId: anchor }),
        moveTask(leo, y, { status: 'DONE', afterTaskId: anchor }),
      ]);
      expect(results.map((r) => r.status)).toEqual(['fulfilled', 'fulfilled']);
      // If the log were written OUTSIDE the transaction, the aborted attempt's
      // entry would survive and the retry would add a second one: 3 entries
      expect(await prisma.activityLog.count({ where: { action: 'task.moved' } })).toBe(2);
    }
  }, 60_000);
});

describe('project and member history', () => {
  it('records project creation, edits, archiving and membership changes', async () => {
    const { maya, leo, projectId } = await seed();
    await as(maya).patch(`/api/v1/projects/${projectId}/members/${leo.id}`, { projectRole: 'OWNER' });
    await as(maya).patch(`/api/v1/projects/${projectId}`, { name: 'Website v2' });
    await as(maya).patch(`/api/v1/projects/${projectId}`, { status: 'ARCHIVED' });
    await as(maya).patch(`/api/v1/projects/${projectId}`, { status: 'ACTIVE' });
    await as(leo).delete(`/api/v1/projects/${projectId}/members/${leo.id}`); // Leo leaves

    const res = await as(maya).get(`/api/v1/projects/${projectId}/activity`);
    expect(actions(res.body)).toEqual([
      'member.removed',
      'project.unarchived',
      'project.archived',
      'project.updated',
      'member.role_changed',
      'member.added',
      'project.created',
    ]);
    const byAction = Object.fromEntries(res.body.activity.map((a: { action: string; metadata: unknown }) => [a.action, a.metadata]));
    expect(byAction['member.removed']).toEqual({ user: { id: leo.id, name: 'Leo Dev' }, left: true });
    expect(byAction['member.role_changed']).toEqual({ user: { id: leo.id, name: 'Leo Dev' }, from: 'MEMBER', to: 'OWNER' });
    expect(byAction['project.updated']).toEqual({ name: 'Website v2', changes: { name: { from: 'Website', to: 'Website v2' } } });
  });
});

describe('who can read activity', () => {
  it('hides project and task feeds from non-members (404)', async () => {
    const { maya, zara, projectId } = await seed();
    const id = (await as(maya).post(`/api/v1/projects/${projectId}/tasks`, { title: 'T' })).body.task.id;
    expect((await as(zara).get(`/api/v1/projects/${projectId}/activity`)).status).toBe(404);
    expect((await as(zara).get(`/api/v1/tasks/${id}/activity`)).status).toBe(404);
    expect((await request(app).get('/api/v1/activity')).status).toBe(401);
  });

  it('GET /activity: everything in my projects (admins: all), paginated', async () => {
    const { admin, maya, zara, projectId } = await seed();
    const otherWs = await prisma.workspace.create({ data: { name: 'Other', ownerId: zara.id } });
    const other = await prisma.project.create({
      data: { name: 'Secret', workspaceId: otherWs.id, members: { create: { userId: zara.id, projectRole: 'OWNER' } } },
    });
    await prisma.activityLog.create({
      data: { actorId: zara.id, action: 'project.created', entityType: 'project', entityId: other.id, projectId: other.id },
    });

    const mine = await as(maya).get('/api/v1/activity');
    expect(mine.body.activity.every((a: { projectId: number }) => a.projectId === projectId)).toBe(true);
    expect(mine.body.activity[0].project).toEqual({ id: projectId, name: 'Website' });
    expect((await as(admin).get('/api/v1/activity')).body.total).toBe(mine.body.total + 1);

    const page = await as(maya).get('/api/v1/activity?page=2&pageSize=1');
    expect(page.body).toMatchObject({ page: 2, pageSize: 1, total: mine.body.total });
    expect(page.body.activity).toHaveLength(1);
  });
});

describe('event bus', () => {
  it('publishes task.assigned on create and on re-assignment, not on other edits', async () => {
    const { maya, leo, projectId } = await seed();
    const seen: DomainEvents['task.assigned'][] = [];
    const off = subscribe('task.assigned', (e) => void seen.push(e));
    try {
      const id = (await as(maya).post(`/api/v1/projects/${projectId}/tasks`, { title: 'T', assigneeId: leo.id })).body.task.id;
      await as(maya).patch(`/api/v1/tasks/${id}`, { title: 'Renamed' });
      await as(maya).patch(`/api/v1/tasks/${id}`, { assigneeId: maya.id });
      expect(seen).toEqual([
        { actorId: maya.id, assigneeId: leo.id, task: { id, title: 'T', projectId } },
        { actorId: maya.id, assigneeId: maya.id, task: { id, title: 'Renamed', projectId } },
      ]);
    } finally {
      off();
    }
  });

  it('publishes comment.added and leave events with what subscribers need', async () => {
    const { maya, leo, projectId } = await seed();
    const comments: DomainEvents['comment.added'][] = [];
    const leave: string[] = [];
    const offs = [
      subscribe('comment.added', (e) => void comments.push(e)),
      subscribe('leave.requested', (e) => void leave.push(`requested by ${e.actorId}, manager ${e.managerId}`)),
      subscribe('leave.decided', (e) => void leave.push(`${e.request.status} for ${e.userId} by ${e.actorId}`)),
    ];
    try {
      const id = (await as(maya).post(`/api/v1/projects/${projectId}/tasks`, { title: 'T', assigneeId: leo.id })).body.task.id;
      await as(maya).post(`/api/v1/tasks/${id}/comments`, { body: 'Hello @leo' });
      expect(comments[0]).toEqual({
        actorId: maya.id,
        comment: { id: expect.any(Number), body: 'Hello @leo' },
        task: { id, title: 'T', projectId, assigneeId: leo.id, reporterId: maya.id },
      });

      // Leo reports to Maya; he applies, she approves
      const team = await prisma.team.create({
        data: { name: 'T', leadId: maya.id, members: { create: { userId: maya.id, designation: 'Lead' } } },
      });
      await prisma.teamMember.create({ data: { userId: leo.id, teamId: team.id, designation: 'Dev', reportsToUserId: maya.id } });
      const type = await prisma.leaveType.create({ data: { name: 'Vacation', yearlyAllowance: 20 } });
      const req = await as(leo).post('/api/v1/leave-requests', { leaveTypeId: type.id, startDate: '2030-03-04', endDate: '2030-03-05' });
      await as(maya).post(`/api/v1/leave-requests/${req.body.request.id}/approve`);
      expect(leave).toEqual([`requested by ${leo.id}, manager ${maya.id}`, `APPROVED for ${leo.id} by ${maya.id}`]);
    } finally {
      offs.forEach((off) => off());
    }
  });

  it('never fails the request when a subscriber crashes (the change is already saved)', async () => {
    const { maya, leo, projectId } = await seed();
    const off = subscribe('task.assigned', () => {
      throw new Error('subscriber bug');
    });
    try {
      const res = await as(maya).post(`/api/v1/projects/${projectId}/tasks`, { title: 'T', assigneeId: leo.id });
      expect(res.status).toBe(201);
      expect(await prisma.task.count()).toBe(1);
    } finally {
      off();
    }
  });

  it('runs every subscriber even if one fails', async () => {
    const ran: string[] = [];
    const offs = [
      subscribe('task.assigned', () => Promise.reject(new Error('first fails'))),
      subscribe('task.assigned', () => void ran.push('second ran')),
    ];
    await publish('task.assigned', { actorId: 1, assigneeId: 2, task: { id: 3, title: 'x', projectId: 4 } });
    offs.forEach((off) => off());
    expect(ran).toEqual(['second ran']);
  });
});
