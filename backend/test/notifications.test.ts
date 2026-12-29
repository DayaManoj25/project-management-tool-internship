import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import type { Role } from '../src/generated/prisma/client';
import { authHeader, createUser, resetDatabase } from './helpers';

// Notifications: which events notify whom, and the API to read them.

createApp(); // a second app: subscribers must still be registered only ONCE
const app = createApp();

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

type U = { id: number; role: Role };
const as = (user: U) => ({
  get: (url: string) => request(app).get(url).set('Authorization', authHeader(user)),
  post: (url: string, body: object = {}) => request(app).post(url).set('Authorization', authHeader(user)).send(body),
  patch: (url: string, body: object) => request(app).patch(url).set('Authorization', authHeader(user)).send(body),
});

// Project "Website": Maya (owner), Leo, Priya. Zara is outside. Leo reports to Maya.
async function seed() {
  const maya = await createUser({ name: 'Maya Manager', email: 'maya@teamflow.example', role: 'MANAGER' });
  const leo = await createUser({ name: 'Leo Dev', email: 'leo@teamflow.example' });
  const priya = await createUser({ name: 'Priya Dev', email: 'priya@teamflow.example' });
  const zara = await createUser({ name: 'Zara Free', email: 'zara@teamflow.example' });
  const workspace = await prisma.workspace.create({ data: { name: 'Engineering', ownerId: maya.id } });
  const project = await prisma.project.create({
    data: {
      name: 'Website',
      workspaceId: workspace.id,
      members: { create: [{ userId: maya.id, projectRole: 'OWNER' }, { userId: leo.id }, { userId: priya.id }] },
    },
  });
  const team = await prisma.team.create({
    data: { name: 'T', leadId: maya.id, members: { create: { userId: maya.id, designation: 'Lead' } } },
  });
  await prisma.teamMember.create({ data: { userId: leo.id, teamId: team.id, designation: 'Dev', reportsToUserId: maya.id } });
  return { maya, leo, priya, zara, project };
}

const notificationsOf = (userId: number) =>
  prisma.notification.findMany({ where: { userId }, orderBy: { id: 'asc' }, select: { type: true, payload: true, read: true } });

describe('which events notify whom', () => {
  it('notifies the assignee (once), but not when you assign yourself', async () => {
    const { maya, leo, project } = await seed();
    const task = await as(maya).post(`/api/v1/projects/${project.id}/tasks`, { title: 'Fix login', assigneeId: leo.id });
    await as(maya).post(`/api/v1/projects/${project.id}/tasks`, { title: 'Mine', assigneeId: maya.id });

    expect(await notificationsOf(leo.id)).toEqual([
      {
        type: 'task.assigned',
        read: false,
        payload: { taskId: task.body.task.id, projectId: project.id, title: 'Fix login', actor: { id: maya.id, name: 'Maya Manager' } },
      },
    ]);
    expect(await notificationsOf(maya.id)).toEqual([]);
  });

  it('notifies @mentioned project members, and the assignee about comments on their task', async () => {
    const { maya, leo, priya, zara, project } = await seed();
    const id = (await as(maya).post(`/api/v1/projects/${project.id}/tasks`, { title: 'T', assigneeId: leo.id })).body.task.id;
    await prisma.notification.deleteMany(); // ignore the assignment notification

    await as(maya).post(`/api/v1/tasks/${id}/comments`, { body: '@priya and @zara and @maya: thoughts?' });
    expect((await notificationsOf(priya.id)).map((n) => n.type)).toEqual(['comment.mention']);
    expect(await notificationsOf(zara.id)).toEqual([]); // not a project member
    expect(await notificationsOf(maya.id)).toEqual([]); // mentioned herself
    expect(await notificationsOf(leo.id)).toEqual([
      expect.objectContaining({
        type: 'comment.on_your_task',
        payload: expect.objectContaining({ excerpt: '@priya and @zara and @maya: thoughts?' }),
      }),
    ]);

    // Mentioning the assignee: ONE notification (the mention), not two
    await prisma.notification.deleteMany();
    await as(priya).post(`/api/v1/tasks/${id}/comments`, { body: '@leo look' });
    expect((await notificationsOf(leo.id)).map((n) => n.type)).toEqual(['comment.mention']);

    // The assignee commenting on their own task: nobody else to tell
    await prisma.notification.deleteMany();
    await as(leo).post(`/api/v1/tasks/${id}/comments`, { body: 'Done!' });
    expect(await prisma.notification.count()).toBe(0);
  });

  it('notifies the manager about a leave request, and the requester about the decision', async () => {
    const { maya, leo } = await seed();
    const type = await prisma.leaveType.create({ data: { name: 'Vacation', yearlyAllowance: 20 } });
    const req = await as(leo).post('/api/v1/leave-requests', { leaveTypeId: type.id, startDate: '2030-03-04', endDate: '2030-03-05' });
    expect(await notificationsOf(maya.id)).toEqual([
      expect.objectContaining({
        type: 'leave.requested',
        payload: expect.objectContaining({
          requestId: req.body.request.id,
          leaveType: 'Vacation',
          days: 2,
          actor: { id: leo.id, name: 'Leo Dev' },
        }),
      }),
    ]);

    await as(maya).post(`/api/v1/leave-requests/${req.body.request.id}/reject`, { note: 'Release week' });
    expect(await notificationsOf(leo.id)).toEqual([
      expect.objectContaining({
        type: 'leave.rejected',
        payload: expect.objectContaining({ note: 'Release week', actor: { id: maya.id, name: 'Maya Manager' } }),
      }),
    ]);
  });
});

describe('notifications API', () => {
  async function seedWithNotifications() {
    const data = await seed();
    const { leo, priya } = data;
    await prisma.notification.createMany({
      data: [
        { userId: leo.id, type: 'task.assigned', payload: { title: 'A' } },
        { userId: leo.id, type: 'task.assigned', payload: { title: 'B' }, read: true },
        { userId: leo.id, type: 'comment.mention', payload: { title: 'C' } },
        { userId: priya.id, type: 'task.assigned', payload: { title: 'Not yours' } },
      ],
    });
    return data;
  }

  it('lists only my notifications, newest first, with the unread count', async () => {
    const { leo } = await seedWithNotifications();
    const res = await as(leo).get('/api/v1/notifications');
    expect(res.status).toBe(200);
    expect(res.body.notifications.map((n: { payload: { title: string } }) => n.payload.title)).toEqual(['C', 'B', 'A']);
    expect(res.body).toMatchObject({ unreadCount: 2, total: 3 });

    const unread = await as(leo).get('/api/v1/notifications?unreadOnly=true');
    expect(unread.body.notifications.map((n: { payload: { title: string } }) => n.payload.title)).toEqual(['C', 'A']);
    expect((await request(app).get('/api/v1/notifications')).status).toBe(401);
  });

  it("marks one as read (only my own: someone else's answers 404) or all at once", async () => {
    const { leo, priya } = await seedWithNotifications();
    const [mine] = (await as(leo).get('/api/v1/notifications?unreadOnly=true')).body.notifications;
    const [hers] = (await as(priya).get('/api/v1/notifications')).body.notifications;

    expect((await as(leo).post(`/api/v1/notifications/${mine.id}/read`)).status).toBe(204);
    expect((await as(leo).post(`/api/v1/notifications/${hers.id}/read`)).status).toBe(404);
    expect((await as(leo).get('/api/v1/notifications')).body.unreadCount).toBe(1);

    expect((await as(leo).post('/api/v1/notifications/read-all')).body).toEqual({ updated: 1 });
    expect((await as(leo).get('/api/v1/notifications')).body.unreadCount).toBe(0);
    expect((await as(priya).get('/api/v1/notifications')).body.unreadCount).toBe(1); // untouched
  });
});
