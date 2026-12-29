import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import type { Role } from '../src/generated/prisma/client';
import { startOfTodayUtc } from '../src/modules/dashboard/dashboard.service';
import { applyForLeave, decideLeave } from '../src/modules/leave/leave.service';
import { authHeader, createUser, resetDatabase } from './helpers';

// INTEGRATION tests for leave: applying (rules), who sees and decides what,
// balances, cancelling, and two race conditions.
// Dates: 2030-03-04 is a Monday (far future, so "not started yet" holds).

const app = createApp();

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

type U = { id: number; role: Role };
const api = (user: U) => ({
  get: (url: string) => request(app).get(url).set('Authorization', authHeader(user)),
  post: (url: string, body: object = {}) => request(app).post(url).set('Authorization', authHeader(user)).send(body),
});

// Org: Ava (admin, top) <- Maya <- Hana <- Leo, Priya.   Zara: no team.
async function seed() {
  const ava = await createUser({ name: 'Ava Admin', email: 'ava@teamflow.example', role: 'ADMIN' });
  const maya = await createUser({ name: 'Maya Manager', email: 'maya@teamflow.example', role: 'MANAGER' });
  const hana = await createUser({ name: 'Hana Lead', email: 'hana@teamflow.example' });
  const leo = await createUser({ name: 'Leo Dev', email: 'leo@teamflow.example' });
  const priya = await createUser({ name: 'Priya Dev', email: 'priya@teamflow.example' });
  const zara = await createUser({ name: 'Zara Free', email: 'zara@teamflow.example' });
  const team = await prisma.team.create({
    data: { name: 'All', leadId: ava.id, members: { create: { userId: ava.id, designation: 'Head' } } },
  });
  const member = (userId: number, reportsToUserId: number) =>
    prisma.teamMember.create({ data: { userId, teamId: team.id, designation: 'X', reportsToUserId } });
  await member(maya.id, ava.id);
  await member(hana.id, maya.id);
  await member(leo.id, hana.id);
  await member(priya.id, hana.id);

  const vacation = await prisma.leaveType.create({ data: { name: 'Vacation', yearlyAllowance: 20 } });
  const sick = await prisma.leaveType.create({ data: { name: 'Sick leave', yearlyAllowance: 10 } });
  const tiny = await prisma.leaveType.create({ data: { name: 'Personal', yearlyAllowance: 3 } });
  return { ava, maya, hana, leo, priya, zara, team, vacation, sick, tiny };
}

const apply = (user: U, leaveTypeId: number, startDate: string, endDate: string, reason?: string) =>
  api(user).post('/api/v1/leave-requests', { leaveTypeId, startDate, endDate, reason });

const balanceOf = (userId: number, leaveTypeId: number, year = 2030) =>
  prisma.leaveBalance.findUnique({ where: { userId_leaveTypeId_year: { userId, leaveTypeId, year } } });

describe('leave types', () => {
  it('lists leave types for any logged-in user', async () => {
    const { zara } = await seed();
    const res = await api(zara).get('/api/v1/leave-types');
    expect(res.body.leaveTypes.map((t: { name: string; yearlyAllowance: number }) => [t.name, t.yearlyAllowance])).toEqual([
      ['Personal', 3],
      ['Sick leave', 10],
      ['Vacation', 20],
    ]);
    expect((await request(app).get('/api/v1/leave-types')).status).toBe(401);
  });
});

describe('applying for leave', () => {
  it('counts working days only and starts as PENDING', async () => {
    const { leo, vacation } = await seed();
    const week = await apply(leo, vacation.id, '2030-03-04', '2030-03-08', 'Family trip');
    expect(week.status).toBe(201);
    expect(week.body.request).toMatchObject({
      days: 5,
      status: 'PENDING',
      reason: 'Family trip',
      startDate: '2030-03-04T00:00:00.000Z',
      user: { id: leo.id },
      leaveType: { id: vacation.id, name: 'Vacation' },
      decidedBy: null,
    });
    const overWeekend = await apply(leo, vacation.id, '2030-03-15', '2030-03-18'); // Fri -> Mon
    expect(overWeekend.body.request.days).toBe(2);
  });

  it('rejects impossible dates (400)', async () => {
    const { leo, vacation } = await seed();
    const cases: [string, string, string][] = [
      ['2030-03-08', '2030-03-04', 'VALIDATION_ERROR'], // end before start
      ['2030-03-09', '2030-03-10', 'NO_WORKING_DAYS'], // a weekend
      ['2030-12-30', '2031-01-02', 'CROSSES_YEAR'],
      ['04-03-2030', '2030-03-08', 'VALIDATION_ERROR'], // not ISO
    ];
    for (const [start, end, code] of cases) {
      const res = await apply(leo, vacation.id, start, end);
      expect([res.status, res.body.error.code]).toEqual([400, code]);
    }
    expect((await apply(leo, 999999, '2030-03-04', '2030-03-04')).status).toBe(404);
  });

  it('refuses overlapping requests, but not ones overlapping a rejected request', async () => {
    const { leo, hana, vacation, sick } = await seed();
    const first = await apply(leo, vacation.id, '2030-03-04', '2030-03-08');
    const overlap = await apply(leo, sick.id, '2030-03-08', '2030-03-12'); // shares Friday, other type: still overlap
    expect([overlap.status, overlap.body.error.code]).toEqual([409, 'OVERLAPPING_REQUEST']);

    await api(hana).post(`/api/v1/leave-requests/${first.body.request.id}/reject`, { note: 'Release week' });
    expect((await apply(leo, sick.id, '2030-03-08', '2030-03-12')).status).toBe(201);
  });

  it('checks the balance, counting PENDING requests as reserved', async () => {
    const { leo, tiny } = await seed(); // Personal: 3 days a year
    expect((await apply(leo, tiny.id, '2030-03-04', '2030-03-05')).status).toBe(201); // 2 days, pending
    const tooMuch = await apply(leo, tiny.id, '2030-04-01', '2030-04-02'); // 2 more: only 1 left
    expect([tooMuch.status, tooMuch.body.error.code]).toEqual([409, 'INSUFFICIENT_BALANCE']);
    expect(tooMuch.body.error.message).toMatch(/only 1 are available/);
    expect((await apply(leo, tiny.id, '2030-04-01', '2030-04-01')).status).toBe(201); // exactly 1: fine
  });
});

describe('who sees which requests', () => {
  it('members see their own; managers their DIRECT reports; admins everyone else', async () => {
    const { ava, maya, hana, leo, priya, zara, vacation } = await seed();
    await apply(leo, vacation.id, '2030-03-04', '2030-03-04');
    await apply(priya, vacation.id, '2030-03-05', '2030-03-05');
    await apply(hana, vacation.id, '2030-03-06', '2030-03-06');

    const names = async (user: U, view: string) =>
      (await api(user).get(`/api/v1/leave-requests?view=${view}`)).body.requests.map((r: { user: { name: string } }) => r.user.name).sort();

    expect(await names(leo, 'mine')).toEqual(['Leo Dev']);
    expect(await names(hana, 'team')).toEqual(['Leo Dev', 'Priya Dev']);
    expect(await names(maya, 'team')).toEqual(['Hana Lead']); // not Leo: skip-level
    expect(await names(zara, 'team')).toEqual([]);
    expect(await names(ava, 'team')).toEqual(['Hana Lead', 'Leo Dev', 'Priya Dev']);
    expect((await api(leo).get('/api/v1/leave-requests?view=everything')).status).toBe(400);
  });

  it('hides a request from everyone but the requester, their manager and admins (404)', async () => {
    const { ava, maya, hana, leo, priya, vacation } = await seed();
    const { body } = await apply(leo, vacation.id, '2030-03-04', '2030-03-04');
    const url = `/api/v1/leave-requests/${body.request.id}`;
    for (const user of [leo, hana, ava]) expect((await api(user).get(url)).status).toBe(200);
    for (const user of [priya, maya]) expect((await api(user).get(url)).status).toBe(404);
    expect((await api(leo).get('/api/v1/leave-requests/999999')).status).toBe(404);
  });
});

describe('approving and rejecting', () => {
  it("lets the direct manager approve: the days move into the balance's used", async () => {
    const { hana, leo, vacation } = await seed();
    const { body } = await apply(leo, vacation.id, '2030-03-04', '2030-03-08');
    const res = await api(hana).post(`/api/v1/leave-requests/${body.request.id}/approve`, { note: 'Enjoy!' });

    expect(res.status).toBe(200);
    expect(res.body.request).toMatchObject({ status: 'APPROVED', decisionNote: 'Enjoy!', decidedBy: { id: hana.id } });
    expect(res.body.request.decidedAt).toEqual(expect.any(String));
    expect(await balanceOf(leo.id, vacation.id)).toMatchObject({ total: 20, used: 5 });

    const again = await api(hana).post(`/api/v1/leave-requests/${body.request.id}/approve`);
    expect([again.status, again.body.error.code]).toEqual([409, 'NOT_PENDING']);
  });

  it('never lets you decide your own request, even as an admin (403); others get 404', async () => {
    const { ava, maya, leo, priya, vacation } = await seed();
    const leos = (await apply(leo, vacation.id, '2030-03-04', '2030-03-04')).body.request.id;
    expect((await api(leo).post(`/api/v1/leave-requests/${leos}/approve`)).status).toBe(403);
    expect((await api(priya).post(`/api/v1/leave-requests/${leos}/approve`)).status).toBe(404); // a peer
    expect((await api(maya).post(`/api/v1/leave-requests/${leos}/approve`)).status).toBe(404); // skip-level

    const avas = (await apply(ava, vacation.id, '2030-03-04', '2030-03-04')).body.request.id;
    expect((await api(ava).post(`/api/v1/leave-requests/${avas}/approve`)).status).toBe(403);
  });

  it('re-checks the balance at approval time (e.g. the allowance was lowered meanwhile)', async () => {
    const { hana, leo, vacation } = await seed();
    const id = (await apply(leo, vacation.id, '2030-03-04', '2030-03-08')).body.request.id; // 5 days
    await prisma.leaveBalance.update({
      where: { userId_leaveTypeId_year: { userId: leo.id, leaveTypeId: vacation.id, year: 2030 } },
      data: { total: 4 },
    });
    const res = await api(hana).post(`/api/v1/leave-requests/${id}/approve`);
    expect([res.status, res.body.error.code]).toEqual([409, 'INSUFFICIENT_BALANCE']);
    expect((await prisma.leaveRequest.findUnique({ where: { id } }))?.status).toBe('PENDING');
  });

  it('lets admins decide for anyone else; rejecting leaves the balance untouched', async () => {
    const { ava, priya, vacation } = await seed();
    const id = (await apply(priya, vacation.id, '2030-03-04', '2030-03-05')).body.request.id;
    const res = await api(ava).post(`/api/v1/leave-requests/${id}/reject`, { note: 'Deadline week' });
    expect(res.body.request).toMatchObject({ status: 'REJECTED', decisionNote: 'Deadline week', decidedBy: { id: ava.id } });
    expect((await balanceOf(priya.id, vacation.id))?.used ?? 0).toBe(0);
  });
});

describe('cancelling', () => {
  it('cancels a pending request, and an approved future one with the days given back', async () => {
    const { hana, leo, vacation } = await seed();
    const pending = (await apply(leo, vacation.id, '2030-03-04', '2030-03-04')).body.request.id;
    expect((await api(leo).post(`/api/v1/leave-requests/${pending}/cancel`)).body.request.status).toBe('CANCELLED');

    const approved = (await apply(leo, vacation.id, '2030-04-01', '2030-04-05')).body.request.id;
    await api(hana).post(`/api/v1/leave-requests/${approved}/approve`);
    expect((await balanceOf(leo.id, vacation.id))?.used).toBe(5);
    expect((await api(leo).post(`/api/v1/leave-requests/${approved}/cancel`)).body.request.status).toBe('CANCELLED');
    expect((await balanceOf(leo.id, vacation.id))?.used).toBe(0);
  });

  it('refuses leave that already started, and cancelling by anyone else', async () => {
    const { hana, leo, priya, vacation } = await seed();
    // approved leave in the past (2020-03-02 is a Monday)
    const past = await prisma.leaveRequest.create({
      data: {
        userId: leo.id,
        leaveTypeId: vacation.id,
        startDate: new Date('2020-03-02'),
        endDate: new Date('2020-03-03'),
        days: 2,
        status: 'APPROVED',
      },
    });
    const started = await api(leo).post(`/api/v1/leave-requests/${past.id}/cancel`);
    expect([started.status, started.body.error.code]).toEqual([409, 'CANNOT_CANCEL']);

    const id = (await apply(leo, vacation.id, '2030-03-04', '2030-03-04')).body.request.id;
    expect((await api(hana).post(`/api/v1/leave-requests/${id}/cancel`)).status).toBe(403); // manager sees it, can't cancel
    expect((await api(priya).post(`/api/v1/leave-requests/${id}/cancel`)).status).toBe(404);
  });
});

describe('GET /api/v1/leave-balances', () => {
  it('shows total, used, pending and available for every type', async () => {
    const { hana, leo, vacation, tiny } = await seed();
    const approved = (await apply(leo, vacation.id, '2030-03-04', '2030-03-08')).body.request.id;
    await api(hana).post(`/api/v1/leave-requests/${approved}/approve`);
    await apply(leo, tiny.id, '2030-05-06', '2030-05-07'); // pending

    const res = await api(leo).get('/api/v1/leave-balances?year=2030');
    expect(res.body.balances).toEqual([
      { leaveType: { id: tiny.id, name: 'Personal' }, year: 2030, total: 3, used: 0, pending: 2, available: 1 },
      { leaveType: expect.objectContaining({ name: 'Sick leave' }), year: 2030, total: 10, used: 0, pending: 0, available: 10 },
      { leaveType: { id: vacation.id, name: 'Vacation' }, year: 2030, total: 20, used: 5, pending: 0, available: 15 },
    ]);
    // default year = this year
    expect((await api(leo).get('/api/v1/leave-balances')).body.balances[0].year).toBe(startOfTodayUtc().getUTCFullYear());
  });

  it("lets a manager see a report's balance, but not a peer (404)", async () => {
    const { hana, leo, priya } = await seed();
    expect((await api(hana).get(`/api/v1/leave-balances?userId=${leo.id}`)).status).toBe(200);
    expect((await api(priya).get(`/api/v1/leave-balances?userId=${leo.id}`)).status).toBe(404);
    expect((await api(hana).get('/api/v1/leave-balances?userId=999999')).status).toBe(404);
  });

  it('the database refuses an overspent balance (CHECK constraint)', async () => {
    const { leo, vacation } = await seed();
    await prisma.leaveBalance.create({ data: { userId: leo.id, leaveTypeId: vacation.id, year: 2030, total: 20, used: 20 } });
    await expect(
      prisma.leaveBalance.update({
        where: { userId_leaveTypeId_year: { userId: leo.id, leaveTypeId: vacation.id, year: 2030 } },
        data: { used: 21 },
      }),
    ).rejects.toThrow();
  });
});

describe('on leave today', () => {
  it('shows ON_LEAVE on the Team Board when approved leave covers today', async () => {
    const { leo, priya, team, vacation } = await seed();
    const today = startOfTodayUtc();
    await prisma.leaveRequest.create({
      data: { userId: leo.id, leaveTypeId: vacation.id, startDate: today, endDate: today, days: 1, status: 'APPROVED' },
    });
    const res = await api(priya).get(`/api/v1/teams/${team.id}/board`);
    const status = (id: number) => res.body.board.members.find((m: { user: { id: number } }) => m.user.id === id).user.status;
    expect(status(leo.id)).toBe('ON_LEAVE');
    expect(status(priya.id)).toBe('AVAILABLE');
  });
});

describe('race conditions', () => {
  it('two applications at once cannot overspend the balance (5 rounds)', async () => {
    for (let round = 0; round < 5; round++) {
      await resetDatabase();
      const { leo, tiny } = await seed(); // 3 days; each request takes 2
      const results = await Promise.allSettled([
        applyForLeave(leo, { leaveTypeId: tiny.id, startDate: '2030-03-04', endDate: '2030-03-05' }),
        applyForLeave(leo, { leaveTypeId: tiny.id, startDate: '2030-04-01', endDate: '2030-04-02' }),
      ]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({
        code: 'INSUFFICIENT_BALANCE',
      });
      expect(await prisma.leaveRequest.count()).toBe(1);
    }
  }, 30_000);

  it('two approvals of the same request at once count the days once (5 rounds)', async () => {
    for (let round = 0; round < 5; round++) {
      await resetDatabase();
      const { ava, hana, leo, vacation } = await seed();
      const req = await applyForLeave(leo, { leaveTypeId: vacation.id, startDate: '2030-03-04', endDate: '2030-03-08' });
      const results = await Promise.allSettled([decideLeave(hana, req.id, 'APPROVED', null), decideLeave(ava, req.id, 'APPROVED', null)]);
      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      expect((results.find((r) => r.status === 'rejected') as PromiseRejectedResult).reason).toMatchObject({ code: 'NOT_PENDING' });
      expect((await balanceOf(leo.id, vacation.id))?.used).toBe(5);
    }
  }, 30_000);
});
