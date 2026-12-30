import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import jwt from 'jsonwebtoken';
import { io as connectClient, type Socket } from 'socket.io-client';
import request from 'supertest';
import { createApp } from '../src/app';
import { env } from '../src/config/env';
import { prisma } from '../src/db/prisma';
import { publish } from '../src/events/bus';
import type { Role } from '../src/generated/prisma/client';
import { signAccessToken } from '../src/modules/auth/tokens';
import { attachRealtime, type ProjectChangedEvent } from '../src/realtime/realtime';
import { authHeader, createUser, resetDatabase } from './helpers';

// LIVE UPDATES: real Socket.IO clients connect to a real (local) server.
// Changes are made through the normal REST API; the tests check who hears
// about them, and who must not.

const app = createApp();
const server = createServer(app);
const realtime = attachRealtime(server);
let url = '';

beforeAll(async () => {
  await new Promise<void>((resolve) => server.listen(0, resolve)); // port 0 = any free port
  url = `http://localhost:${(server.address() as AddressInfo).port}`;
  await realtime.ready;
});
beforeEach(resetDatabase);
afterAll(async () => {
  await realtime.close();
  await prisma.$disconnect();
});

type U = { id: number; role: Role };
const as = (user: U) => ({
  post: (path: string, body: object = {}) => request(app).post(path).set('Authorization', authHeader(user)).send(body),
  patch: (path: string, body: object) => request(app).patch(path).set('Authorization', authHeader(user)).send(body),
  delete: (path: string) => request(app).delete(path).set('Authorization', authHeader(user)),
});

// A test client that RECORDS every message it receives
type Client = Socket & { received: { event: string; data?: unknown }[] };
const clients: Client[] = [];
afterEach(() => clients.splice(0).forEach((client) => client.disconnect()));

function client(auth: { token?: string }): Client {
  const socket = connectClient(url, { auth, transports: ['websocket'], reconnection: false, forceNew: true }) as Client;
  socket.received = [];
  socket.onAny((event: string, data?: unknown) => socket.received.push({ event, data }));
  clients.push(socket);
  return socket;
}

async function connectAs(user: U): Promise<Client> {
  const socket = client({ token: signAccessToken({ sub: user.id, role: user.role }) });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('connect_error', reject);
  });
  return socket;
}

function connectError(socket: Client): Promise<Error & { data?: { code: string } }> {
  return new Promise((resolve, reject) => {
    socket.once('connect_error', resolve);
    socket.once('connect', () => reject(new Error('should not connect')));
  });
}

const join = (socket: Client, projectId: unknown) => socket.emitWithAck('project:join', projectId);

// Wait until the client has received a message matching `match` (or fail after 2 s)
async function waitFor(socket: Client, event: string, match: (data: unknown) => boolean = () => true) {
  const deadline = Date.now() + 2000;
  for (;;) {
    const found = socket.received.find((m) => m.event === event && match(m.data));
    if (found) return found.data;
    if (Date.now() > deadline) throw new Error(`no "${event}" received; got ${JSON.stringify(socket.received)}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
// For "must NOT receive" checks: messages to everyone leave the server at the
// same moment, so once another client got its copy, a short pause is plenty.
const settle = () => new Promise((r) => setTimeout(r, 150));

// Project "Website": Maya (owner) and Leo. Zara is not a member.
async function seed() {
  const maya = await createUser({ name: 'Maya Owner', email: 'maya@teamflow.example', role: 'MANAGER' });
  const leo = await createUser({ name: 'Leo Dev', email: 'leo@teamflow.example' });
  const zara = await createUser({ name: 'Zara Outside', email: 'zara@teamflow.example' });
  const workspace = await prisma.workspace.create({ data: { name: 'Engineering', ownerId: maya.id } });
  const project = await prisma.project.create({
    data: {
      name: 'Website',
      workspaceId: workspace.id,
      members: { create: [{ userId: maya.id, projectRole: 'OWNER' }, { userId: leo.id }] },
    },
  });
  return { maya, leo, zara, project };
}

describe('connecting', () => {
  it('refuses a connection without a token, or with a bad or expired one', async () => {
    const { leo } = await seed();

    const missing = await connectError(client({}));
    expect(missing.data?.code).toBe('UNAUTHORIZED');

    const forged = await connectError(
      client({ token: jwt.sign({ sub: leo.id, role: leo.role }, 'not-the-real-secret-not-the-real-secret') }),
    );
    expect(forged.data?.code).toBe('INVALID_ACCESS_TOKEN');

    const expired = jwt.sign({ sub: leo.id, role: leo.role }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: -10 });
    expect((await connectError(client({ token: expired }))).data?.code).toBe('INVALID_ACCESS_TOKEN');
  });

  it('refuses a valid token of a user who was deleted', async () => {
    const { zara } = await seed();
    const token = signAccessToken({ sub: zara.id, role: zara.role });
    await prisma.user.delete({ where: { id: zara.id } });
    expect((await connectError(client({ token }))).data?.code).toBe('UNAUTHORIZED');
  });

  it('refuses (instead of hanging) when checking the user fails unexpectedly, e.g. the database is down', async () => {
    const { leo } = await seed();
    const lookup = jest.spyOn(prisma.user, 'findUnique').mockRejectedValueOnce(new Error('connection refused'));
    try {
      const err = await connectError(client({ token: signAccessToken({ sub: leo.id, role: leo.role }) }));
      expect(err.message).toBe('Server error'); // no internal details leak to the client
    } finally {
      lookup.mockRestore();
    }
  });

  it('hangs up when the access token expires (the client then reconnects with a fresh one)', async () => {
    const { leo } = await seed();
    const shortLived = jwt.sign({ sub: leo.id, role: leo.role }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256', expiresIn: 2 });
    // 2, not 1: token times are whole seconds, so "1" can mean almost nothing left
    const socket = client({ token: shortLived });
    await new Promise<void>((resolve) => socket.once('connect', () => resolve()));
    const reason = await new Promise((resolve) => socket.once('disconnect', resolve));
    expect(reason).toBe('io server disconnect'); // the SERVER closed it, on purpose
  });
});

describe('project channels', () => {
  it('lets members join a project channel, and nobody else', async () => {
    const { maya, zara, project } = await seed();
    expect(await join(await connectAs(maya), project.id)).toEqual({ ok: true });
    expect(await join(await connectAs(zara), project.id)).toEqual({ ok: false, error: 'NOT_FOUND' });
    expect(await join(await connectAs(zara), 9999)).toEqual({ ok: false, error: 'NOT_FOUND' }); // same answer: no probing
    expect(await join(await connectAs(maya), 'drop table')).toEqual({ ok: false, error: 'BAD_REQUEST' });
  });

  it('tells everyone watching the board about task changes, with ids only', async () => {
    const { maya, leo, zara, project } = await seed();
    const leoTab = await connectAs(leo);
    await join(leoTab, project.id);
    const zaraTab = await connectAs(zara);
    await join(zaraTab, project.id); // refused, so she must hear nothing

    const created = await as(maya).post(`/api/v1/projects/${project.id}/tasks`, { title: 'Secret roadmap' });
    const taskId = created.body.task.id;
    expect(await waitFor(leoTab, 'project:changed')).toEqual({ projectId: project.id, taskId, kind: 'task.created', actorId: maya.id });

    await as(maya).patch(`/api/v1/tasks/${taskId}/position`, { status: 'DONE', afterTaskId: null });
    await waitFor(leoTab, 'project:changed', (d) => (d as ProjectChangedEvent).kind === 'task.moved');
    await as(maya).patch(`/api/v1/tasks/${taskId}`, { priority: 'URGENT' });
    await waitFor(leoTab, 'project:changed', (d) => (d as ProjectChangedEvent).kind === 'task.updated');
    await as(maya).post(`/api/v1/tasks/${taskId}/comments`, { body: 'Nice' });
    await waitFor(leoTab, 'project:changed', (d) => (d as ProjectChangedEvent).kind === 'comment.added');
    await as(maya).delete(`/api/v1/tasks/${taskId}`);
    await waitFor(leoTab, 'project:changed', (d) => (d as ProjectChangedEvent).kind === 'task.deleted');

    await settle();
    expect(zaraTab.received).toEqual([]);
    // The title never travels over the socket: clients re-fetch through the API
    expect(JSON.stringify(leoTab.received)).not.toContain('Secret roadmap');
  });

  it('stops sending after leaving the channel', async () => {
    const { maya, leo, project } = await seed();
    const leoTab = await connectAs(leo);
    const mayaTab = await connectAs(maya);
    await join(leoTab, project.id);
    await join(mayaTab, project.id);
    leoTab.emit('project:leave', project.id);
    await settle();

    await as(maya).post(`/api/v1/projects/${project.id}/tasks`, { title: 'After leaving' });
    await waitFor(mayaTab, 'project:changed');
    await settle();
    expect(leoTab.received).toEqual([]);
  });

  it('takes a removed member out of the channel (after telling them)', async () => {
    const { maya, leo, project } = await seed();
    const leoTab = await connectAs(leo);
    const mayaTab = await connectAs(maya);
    await join(leoTab, project.id);
    await join(mayaTab, project.id);

    await as(maya).delete(`/api/v1/projects/${project.id}/members/${leo.id}`);
    expect(await waitFor(leoTab, 'project:changed')).toEqual(expect.objectContaining({ kind: 'member.removed' }));

    leoTab.received = [];
    await as(maya).post(`/api/v1/projects/${project.id}/tasks`, { title: 'Leo must not hear this' });
    await waitFor(mayaTab, 'project:changed', (d) => (d as ProjectChangedEvent).kind === 'task.created');
    await settle();
    expect(leoTab.received).toEqual([]);
  });
});

describe('removing a member', () => {
  it('takes effect on this server at once, without waiting for Redis', async () => {
    const { maya, leo, project } = await seed();
    await join(await connectAs(leo), project.id);
    await join(await connectAs(maya), project.id);
    const inRoom = () => realtime.io.sockets.adapter.rooms.get(`project:${project.id}`)?.size ?? 0;
    expect(inRoom()).toBe(2);
    // No network round trip fits between these two lines
    await publish('project.changed', { actorId: maya.id, projectId: project.id, taskId: null, kind: 'member.removed', memberId: leo.id });
    expect(inRoom()).toBe(1);
  });
});

describe('notifications', () => {
  it('pushes "notifications changed" to the person notified (every tab), and nobody else', async () => {
    const { maya, leo, zara, project } = await seed();
    const leoTab1 = await connectAs(leo);
    const leoTab2 = await connectAs(leo);
    const zaraTab = await connectAs(zara);
    const mayaTab = await connectAs(maya);

    // Leo is assigned: only Leo's tabs hear about it (no project channel needed)
    await as(maya).post(`/api/v1/projects/${project.id}/tasks`, { title: 'For Leo', assigneeId: leo.id });
    await waitFor(leoTab1, 'notifications:changed');
    await waitFor(leoTab2, 'notifications:changed');
    await settle();
    expect(zaraTab.received).toEqual([]);
    expect(mayaTab.received).toEqual([]); // the actor isn't notified about her own action

    // Reading it in one tab updates the unread count in his other tab
    leoTab2.received = [];
    const [notification] = await prisma.notification.findMany({ where: { userId: leo.id } });
    await request(app).post(`/api/v1/notifications/${notification.id}/read`).set('Authorization', authHeader(leo));
    await waitFor(leoTab2, 'notifications:changed');
  });
});
