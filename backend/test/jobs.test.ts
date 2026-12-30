import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Emitter } from '@socket.io/redis-emitter';
import { Queue } from 'bullmq';
import { io as connectClient, type Socket } from 'socket.io-client';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import { subscribe } from '../src/events/bus';
import type { Role, TaskStatus } from '../src/generated/prisma/client';
import { runDailyDigest } from '../src/jobs/daily-digest';
import { runLeaveBalanceReset } from '../src/jobs/leave-balance-reset';
import { runOverdueAlerts } from '../src/jobs/overdue-alerts';
import { QUEUE_NAME, closeJobsQueue, redisConnection, scheduleJobs } from '../src/jobs/queue';
import { startWorker } from '../src/jobs/worker-runtime';
import { signAccessToken } from '../src/modules/auth/tokens';
import { attachRealtime } from '../src/realtime/realtime';
import { userRoom } from '../src/realtime/rooms';
import { authHeader, createUser, resetDatabase } from './helpers';

// BACKGROUND JOBS: what each job does (called directly, with a fixed date),
// that running a job TWICE changes nothing (idempotency), and the real
// pipeline: API "run now" -> Redis queue -> worker -> notification ->
// pushed live to the browser through Redis.

const REDIS_URL = process.env.REDIS_URL!;
const app = createApp();
const redis = redisConnection(REDIS_URL);
const queue = new Queue(QUEUE_NAME, { connection: redis });

beforeEach(async () => {
  await resetDatabase();
  await queue.obliterate({ force: true }); // empty the test queue (Redis database 1)
});
afterAll(async () => {
  await closeJobsQueue();
  await queue.close();
  await redis.quit();
  await prisma.$disconnect();
});

// Waits for a promise, but gives up after `ms`. Without a limit, a message
// that never arrives would wait FOREVER: Jest fails the test at its timeout,
// but the `finally` cleanup below never runs, the worker and sockets stay
// open, and the test process never exits (found when a planted bug hung
// the whole run).
function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`timed out waiting for ${what}`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// Wednesday 12 June 2030, 08:00 UTC
const NOW = new Date('2030-06-12T08:00:00Z');
const date = (iso: string) => new Date(`${iso}T00:00:00Z`);

type U = { id: number; role: Role };

async function seed() {
  const maya = await createUser({ name: 'Maya Owner', email: 'maya@teamflow.example', role: 'MANAGER' });
  const leo = await createUser({ name: 'Leo Dev', email: 'leo@teamflow.example' });
  const priya = await createUser({ name: 'Priya Dev', email: 'priya@teamflow.example' });
  const admin = await createUser({ name: 'Ada Admin', email: 'admin@teamflow.example', role: 'ADMIN' });
  const workspace = await prisma.workspace.create({ data: { name: 'Engineering', ownerId: maya.id } });
  const project = await prisma.project.create({ data: { name: 'Website', workspaceId: workspace.id } });
  const archived = await prisma.project.create({ data: { name: 'Old site', workspaceId: workspace.id, status: 'ARCHIVED' } });
  const vacation = await prisma.leaveType.create({ data: { name: 'Vacation', yearlyAllowance: 20 } });
  const sick = await prisma.leaveType.create({ data: { name: 'Sick', yearlyAllowance: 10 } });
  let position = 0;
  const task = (title: string, opts: { assignee?: U | null; due?: string; status?: TaskStatus; projectId?: number } = {}) =>
    prisma.task.create({
      data: {
        title,
        projectId: opts.projectId ?? project.id,
        status: opts.status ?? 'TODO',
        position: (position += 1000),
        reporterId: maya.id,
        assigneeId: opts.assignee === undefined ? leo.id : (opts.assignee?.id ?? null),
        dueDate: opts.due ? date(opts.due) : null,
      },
    });
  const onLeaveToday = (user: U) =>
    prisma.leaveRequest.create({
      data: {
        userId: user.id,
        leaveTypeId: vacation.id,
        startDate: date('2030-06-10'),
        endDate: date('2030-06-14'),
        days: 5,
        status: 'APPROVED',
      },
    });
  return { maya, leo, priya, admin, project, archived, vacation, sick, task, onLeaveToday };
}

const notificationsOf = (userId: number, type: string) =>
  prisma.notification.findMany({ where: { userId, type }, orderBy: { id: 'asc' }, select: { payload: true, dedupeKey: true } });

describe('overdue alerts', () => {
  it('alerts the assignee once per overdue task, skipping done, unassigned, archived and people on leave', async () => {
    const { leo, priya, archived, task, onLeaveToday } = await seed();
    const late = await task('Fix login', { due: '2030-06-10' });
    await task('Done already', { due: '2030-06-01', status: 'DONE' });
    await task('Nobody', { due: '2030-06-01', assignee: null });
    await task('Archived', { due: '2030-06-01', projectId: archived.id });
    await task('Due today, not late yet', { due: '2030-06-12' });
    await task("Priya's, but she's on leave", { due: '2030-06-01', assignee: priya });
    await onLeaveToday(priya);

    expect(await runOverdueAlerts(NOW)).toEqual({ overdueTasks: 2, skippedOnLeave: 1, notified: 1 });
    expect(await notificationsOf(leo.id, 'task.overdue')).toEqual([
      {
        payload: { taskId: late.id, projectId: late.projectId, title: 'Fix login', dueDate: '2030-06-10T00:00:00.000Z', daysOverdue: 2 },
        dedupeKey: `task.overdue:${late.id}:2030-06-10`,
      },
    ]);
    expect(await notificationsOf(priya.id, 'task.overdue')).toEqual([]);
  });

  it('is safe to run again (the same day, the next day, or twice at once)', async () => {
    const { leo, task } = await seed();
    const late = await task('Fix login', { due: '2030-06-10' });

    await runOverdueAlerts(NOW);
    await Promise.all([runOverdueAlerts(NOW), runOverdueAlerts(NOW)]); // a retry racing a scheduled run
    await runOverdueAlerts(new Date('2030-06-13T08:00:00Z'));
    expect(await notificationsOf(leo.id, 'task.overdue')).toHaveLength(1);

    // A NEW due date that is missed again is new news
    await prisma.task.update({ where: { id: late.id }, data: { dueDate: date('2030-06-11') } });
    expect((await runOverdueAlerts(NOW)).notified).toBe(1);
    expect(await notificationsOf(leo.id, 'task.overdue')).toHaveLength(2);
  });

  it('announces only notifications it really created (a repeat run pushes nothing)', async () => {
    const { leo, task } = await seed();
    await task('Fix login', { due: '2030-06-10' });
    const announced: number[][] = [];
    const stop = subscribe('notifications.changed', ({ userIds }) => void announced.push(userIds));
    try {
      await runOverdueAlerts(NOW);
      await runOverdueAlerts(NOW);
    } finally {
      stop();
    }
    expect(announced).toEqual([[leo.id]]);
  });
});

describe('daily digest', () => {
  it("counts each person's overdue, due-today and due-soon tasks in one query", async () => {
    const { leo, priya, maya, archived, task, onLeaveToday } = await seed();
    await task('Late', { due: '2030-06-11' });
    await task('Today', { due: '2030-06-12' });
    await task('Friday', { due: '2030-06-14' });
    await task('In 7 days', { due: '2030-06-19' });
    await task('In 8 days', { due: '2030-06-20' }); // not "soon"
    await task('No date');
    await task('Done', { due: '2030-06-12', status: 'DONE' }); // not open
    await task('Archived', { due: '2030-06-12', projectId: archived.id }); // not counted
    await task('Far away', { due: '2030-09-01', assignee: maya }); // nothing soon: no digest
    await task("Priya's", { due: '2030-06-12', assignee: priya });
    await onLeaveToday(priya); // on leave: no digest

    expect(await runDailyDigest(NOW)).toEqual({ peopleWithOpenTasks: 3, notified: 1 });
    expect(await notificationsOf(leo.id, 'digest.daily')).toEqual([
      { payload: { date: '2030-06-12', overdue: 1, dueToday: 1, dueSoon: 2, open: 6 }, dedupeKey: `digest.daily:${leo.id}:2030-06-12` },
    ]);
    expect(await notificationsOf(maya.id, 'digest.daily')).toEqual([]);
    expect(await notificationsOf(priya.id, 'digest.daily')).toEqual([]);

    await runDailyDigest(NOW); // again the same day: nothing new
    expect(await notificationsOf(leo.id, 'digest.daily')).toHaveLength(1);
  });
});

describe('leave balance reset', () => {
  it("creates everyone's balances for the new year, keeping rows that already exist", async () => {
    const { leo, maya, vacation, sick } = await seed();
    // Leo booked 3 days of January leave back in December: his 2031 row exists
    await prisma.leaveBalance.create({ data: { userId: leo.id, leaveTypeId: vacation.id, year: 2031, total: 20, used: 3 } });

    const result = await runLeaveBalanceReset(NOW, 2031);
    expect(result).toEqual({ year: 2031, balancesCreated: 4 * 2 - 1, notified: 4 });
    expect(
      await prisma.leaveBalance.findMany({
        where: { userId: leo.id, year: 2031 },
        orderBy: { leaveTypeId: 'asc' },
        select: { leaveTypeId: true, total: true, used: true },
      }),
    ).toEqual([
      { leaveTypeId: vacation.id, total: 20, used: 3 }, // untouched
      { leaveTypeId: sick.id, total: 10, used: 0 },
    ]);
    expect(await notificationsOf(maya.id, 'leave.balances_ready')).toEqual([
      {
        payload: {
          year: 2031,
          balances: [
            { leaveType: 'Sick', total: 10 },
            { leaveType: 'Vacation', total: 20 },
          ],
        },
        dedupeKey: `leave.balances_ready:${maya.id}:2031`,
      },
    ]);

    expect(await runLeaveBalanceReset(NOW, 2031)).toEqual({ year: 2031, balancesCreated: 0, notified: 0 }); // twice: no change
  });
});

describe('the queue (Redis + worker)', () => {
  it('registers each schedule once, however often the worker starts, and drops schedules of removed jobs', async () => {
    await queue.upsertJobScheduler('weekly-report', { pattern: '0 9 * * 1' }, { name: 'weekly-report' }); // a job that was removed from the code
    await scheduleJobs(queue);
    await scheduleJobs(queue); // a restart
    const schedules = await queue.getJobSchedulers();
    expect(schedules.map((s) => [s.key, s.pattern]).sort((a, b) => a.join().localeCompare(b.join()))).toEqual([
      ['attachment-cleanup', '30 3 * * *'],
      ['daily-digest', '0 7 * * 1-5'],
      ['leave-balance-reset', '5 0 1 1 *'],
      ['overdue-alerts', '0 8 * * *'],
    ]);
  });

  it('only admins can see jobs or run one; unknown jobs are 404', async () => {
    const { leo, admin } = await seed();
    expect((await request(app).get('/api/v1/admin/jobs').set('Authorization', authHeader(leo))).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/jobs/overdue-alerts/run').set('Authorization', authHeader(leo))).status).toBe(403);
    expect((await request(app).post('/api/v1/admin/jobs/rm-rf/run').set('Authorization', authHeader(admin))).status).toBe(404);
    expect(
      (await request(app).post('/api/v1/admin/jobs/leave-balance-reset/run').set('Authorization', authHeader(admin)).send({ year: 'next' }))
        .status,
    ).toBe(400);
  });

  it('runs a job end to end: API -> queue -> worker -> notification pushed live to the browser', async () => {
    const { leo, admin, task } = await seed();
    await task('Fix login', { due: '2020-01-01' }); // long overdue, whatever today is

    // The API server, as a SEPARATE process would see it: it doesn't get the
    // worker's in-process events, only what arrives through Redis.
    const server = createServer(app);
    const realtime = attachRealtime(server, { forwardBusEvents: false });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    await within(realtime.ready, 3000, 'the Redis subscription');
    const socket: Socket = connectClient(`http://localhost:${(server.address() as AddressInfo).port}`, {
      auth: { token: signAccessToken({ sub: leo.id, role: leo.role }) },
      transports: ['websocket'],
      reconnection: false,
    });
    const pushed = new Promise<void>((resolve) => socket.once('notifications:changed', () => resolve()));
    await new Promise<void>((resolve, reject) => {
      socket.once('connect', () => resolve());
      socket.once('connect_error', reject);
    });

    const worker = await startWorker(REDIS_URL, { schedule: false });
    try {
      const res = await request(app).post('/api/v1/admin/jobs/overdue-alerts/run').set('Authorization', authHeader(admin));
      expect(res.status).toBe(202);

      await within(pushed, 3000, 'the live notification'); // Leo's browser heard about it, via the worker's Redis emitter
      expect(await notificationsOf(leo.id, 'task.overdue')).toHaveLength(1);

      // The message is sent from INSIDE the job, so the job may need another
      // moment to be marked as completed
      const overview = async () => (await request(app).get('/api/v1/admin/jobs').set('Authorization', authHeader(admin))).body;
      let jobs = await overview();
      for (let i = 0; i < 40 && jobs.recent[0]?.state !== 'completed'; i++) {
        await new Promise((r) => setTimeout(r, 50));
        jobs = await overview();
      }
      expect(jobs.recent[0]).toEqual(
        expect.objectContaining({
          id: res.body.job.id,
          name: 'overdue-alerts',
          state: 'completed',
          result: { overdueTasks: 1, skippedOnLeave: 0, notified: 1 },
        }),
      );
      expect(jobs.schedules.map((s: { name: string }) => s.name)).toEqual([
        'overdue-alerts',
        'daily-digest',
        'leave-balance-reset',
        'attachment-cleanup',
      ]);
    } finally {
      socket.disconnect();
      await worker.close();
      await realtime.close();
    }
  });

  it('a message put into Redis by another process reaches only that user', async () => {
    const { leo, priya } = await seed();
    const server = createServer(app);
    const realtime = attachRealtime(server, { forwardBusEvents: false });
    await new Promise<void>((resolve) => server.listen(0, resolve));
    await within(realtime.ready, 3000, 'the Redis subscription');
    const url = `http://localhost:${(server.address() as AddressInfo).port}`;
    const connect = (user: U) =>
      new Promise<Socket>((resolve, reject) => {
        const s = connectClient(url, {
          auth: { token: signAccessToken({ sub: user.id, role: user.role }) },
          transports: ['websocket'],
          reconnection: false,
        });
        s.once('connect', () => resolve(s));
        s.once('connect_error', reject);
      });
    const [leoTab, priyaTab] = await Promise.all([connect(leo), connect(priya)]);
    const priyaGot: string[] = [];
    priyaTab.onAny((event: string) => priyaGot.push(event));
    try {
      const leoGot = new Promise<void>((resolve) => leoTab.once('notifications:changed', () => resolve()));
      new Emitter(redis).to(userRoom(leo.id)).emit('notifications:changed');
      await within(leoGot, 3000, "Leo's message");
      await new Promise((r) => setTimeout(r, 150));
      expect(priyaGot).toEqual([]);
    } finally {
      leoTab.disconnect();
      priyaTab.disconnect();
      await realtime.close();
    }
  });
});
