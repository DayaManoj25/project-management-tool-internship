import { prisma } from '../../db/prisma';
import { serializableTransaction } from '../../db/transaction';
import { publish } from '../../events/bus';
import { Prisma } from '../../generated/prisma/client';
import { AppError, forbidden, notFound } from '../../lib/errors';
import { pageToSkipTake } from '../../lib/schemas';
import type { AuthUser } from '../../middleware/authenticate';
import { startOfTodayUtc } from '../../lib/dates';
import { userSummaryFields } from '../tasks/task.fields';
import type { ApplyLeaveInput, ListLeaveQuery } from './leave.schemas';
import { countWorkingDays, parseCalendarDate, startOfYearUtc } from './working-days';

// LEAVE MANAGEMENT
//
// Who may do what (the "manager" is the requester's DIRECT manager from the
// org chart, team_members.reports_to_user_id):
//
//   action              | requester | their manager | admin | anyone else
//   --------------------|-----------|---------------|-------|------------
//   see the request     |   yes     |     yes       |  yes  |  no (404)
//   approve / reject    |   NO      |     yes       |  yes  |  no (404)
//   cancel              |   yes     |     no (403)  |  no   |  no (404)
//
// Balances: `used` counts APPROVED days. PENDING requests RESERVE days, so
// filing several requests at once can't overbook the balance.
// Every write runs in a SERIALIZABLE transaction: two approvals (or two
// applications) at the same moment can't spend the same days twice.

type Tx = Prisma.TransactionClient;
const err = (status: number, code: string, message: string) => new AppError(status, code, message);

const requestFields = {
  id: true,
  startDate: true,
  endDate: true,
  days: true,
  reason: true,
  status: true,
  createdAt: true,
  decidedAt: true,
  decisionNote: true,
  user: { select: userSummaryFields },
  leaveType: { select: { id: true, name: true } },
  decidedBy: { select: userSummaryFields },
} satisfies Prisma.LeaveRequestSelect;

// ---- Access rules ----

async function managerIdOf(db: Tx, userId: number): Promise<number | null> {
  const member = await db.teamMember.findUnique({ where: { userId }, select: { reportsToUserId: true } });
  return member?.reportsToUserId ?? null;
}

function canSee(actor: AuthUser, ownerId: number, managerId: number | null) {
  return actor.id === ownerId || actor.id === managerId || actor.role === 'ADMIN';
}

// Never your own request, even as an admin (no self-approval)
function canDecide(actor: AuthUser, ownerId: number, managerId: number | null) {
  return actor.id !== ownerId && (actor.id === managerId || actor.role === 'ADMIN');
}

// ---- Balances ----

const yearRange = (year: number) => ({ gte: startOfYearUtc(year), lt: startOfYearUtc(year + 1) });

// The balance row for (user, type, year), created on first use with the type's allowance.
async function ensureBalance(tx: Tx, userId: number, leaveTypeId: number, year: number) {
  const key = { userId_leaveTypeId_year: { userId, leaveTypeId, year } };
  const existing = await tx.leaveBalance.findUnique({ where: key });
  if (existing) return existing;
  const type = await tx.leaveType.findUniqueOrThrow({ where: { id: leaveTypeId }, select: { yearlyAllowance: true } });
  // Two requests can create the SAME balance row at the same moment (found by
  // the race test). A plain INSERT then fails with a duplicate-key error (P2002),
  // which is NOT a retryable conflict -> 500. "INSERT ... ON CONFLICT DO NOTHING"
  // (createMany + skipDuplicates) makes Postgres report a serialization failure
  // instead, so serializableTransaction retries and the retry finds the row.
  await tx.leaveBalance.createMany({
    data: [{ userId, leaveTypeId, year, total: type.yearlyAllowance }],
    skipDuplicates: true,
  });
  return tx.leaveBalance.findUniqueOrThrow({ where: key });
}

async function pendingDays(tx: Tx, userId: number, leaveTypeId: number, year: number) {
  const { _sum } = await tx.leaveRequest.aggregate({
    where: { userId, leaveTypeId, status: 'PENDING', startDate: yearRange(year) },
    _sum: { days: true },
  });
  return _sum.days ?? 0;
}

// ---- Endpoints ----

export function listLeaveTypes() {
  return prisma.leaveType.findMany({ select: { id: true, name: true, yearlyAllowance: true }, orderBy: { name: 'asc' } });
}

export async function applyForLeave(actor: AuthUser, { leaveTypeId, startDate, endDate, reason }: ApplyLeaveInput) {
  const start = parseCalendarDate(startDate);
  const end = parseCalendarDate(endDate);
  const year = start.getUTCFullYear();
  // Balances are per calendar year, so a request may not cross New Year
  if (end.getUTCFullYear() !== year) {
    throw err(400, 'CROSSES_YEAR', 'Leave cannot cross into the next year; split it into two requests');
  }
  const days = countWorkingDays(start, end);
  if (days === 0) throw err(400, 'NO_WORKING_DAYS', 'These dates are all on a weekend');

  const { id } = await serializableTransaction(async (tx) => {
    const type = await tx.leaveType.findUnique({ where: { id: leaveTypeId }, select: { id: true } });
    if (!type) throw notFound('Leave type not found');

    // Two ranges overlap when each starts before the other ends
    const overlapping = await tx.leaveRequest.findFirst({
      where: { userId: actor.id, status: { in: ['PENDING', 'APPROVED'] }, startDate: { lte: end }, endDate: { gte: start } },
      select: { id: true },
    });
    if (overlapping) throw err(409, 'OVERLAPPING_REQUEST', 'You already have leave requested or approved in these dates');

    const balance = await ensureBalance(tx, actor.id, leaveTypeId, year);
    const available = balance.total - balance.used - (await pendingDays(tx, actor.id, leaveTypeId, year));
    if (days > available) {
      throw err(409, 'INSUFFICIENT_BALANCE', `This needs ${days} working days but only ${available} are available`);
    }

    return tx.leaveRequest.create({
      data: { userId: actor.id, leaveTypeId, startDate: start, endDate: end, days, reason: reason ?? null },
      select: { id: true },
    });
  });
  const created = await prisma.leaveRequest.findUniqueOrThrow({ where: { id }, select: requestFields });
  // After commit: e.g. notify the manager who has to decide
  await publish('leave.requested', {
    actorId: actor.id,
    managerId: await managerIdOf(prisma, actor.id),
    request: { id, leaveType: created.leaveType.name, startDate: start, endDate: end, days },
  });
  return created;
}

export async function listLeaveRequests(actor: AuthUser, { view, status, page, pageSize }: ListLeaveQuery) {
  const who: Prisma.LeaveRequestWhereInput =
    view === 'mine'
      ? { userId: actor.id }
      : actor.role === 'ADMIN'
        ? { userId: { not: actor.id } }
        : { user: { teamMembership: { reportsToUserId: actor.id } } }; // my direct reports
  const where: Prisma.LeaveRequestWhereInput = { ...who, ...(status && { status }) };

  const [requests, total] = await prisma.$transaction(
    [
      prisma.leaveRequest.findMany({
        where,
        select: requestFields,
        orderBy: [{ startDate: 'desc' }, { id: 'desc' }],
        ...pageToSkipTake(page, pageSize),
      }),
      prisma.leaveRequest.count({ where }),
    ],
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
  return { requests, page, pageSize, total };
}

export async function getLeaveRequest(actor: AuthUser, id: number) {
  const request = await prisma.leaveRequest.findUnique({ where: { id }, select: { ...requestFields, userId: true } });
  if (!request || !canSee(actor, request.userId, await managerIdOf(prisma, request.userId))) {
    throw notFound('Leave request not found');
  }
  const { userId: _ownerId, ...dto } = request;
  return dto;
}

export async function decideLeave(actor: AuthUser, id: number, decision: 'APPROVED' | 'REJECTED', note: string | null) {
  await serializableTransaction(async (tx) => {
    const request = await tx.leaveRequest.findUnique({
      where: { id },
      select: { userId: true, status: true, leaveTypeId: true, startDate: true, days: true },
    });
    const managerId = request ? await managerIdOf(tx, request.userId) : null;
    if (!request || !canSee(actor, request.userId, managerId)) throw notFound('Leave request not found');
    if (!canDecide(actor, request.userId, managerId)) throw forbidden('You cannot decide on your own leave request');
    if (request.status !== 'PENDING') throw err(409, 'NOT_PENDING', `This request is already ${request.status.toLowerCase()}`);

    if (decision === 'APPROVED') {
      const year = request.startDate.getUTCFullYear();
      const balance = await ensureBalance(tx, request.userId, request.leaveTypeId, year);
      // Re-check: other requests may have been approved since this one was filed
      if (balance.used + request.days > balance.total) {
        throw err(409, 'INSUFFICIENT_BALANCE', 'Not enough leave left to approve this request');
      }
      await tx.leaveBalance.update({
        where: { userId_leaveTypeId_year: { userId: request.userId, leaveTypeId: request.leaveTypeId, year } },
        data: { used: { increment: request.days } },
      });
    }

    await tx.leaveRequest.update({
      where: { id },
      data: { status: decision, decidedById: actor.id, decidedAt: new Date(), decisionNote: note },
    });
  });
  const decided = await getLeaveRequest(actor, id);
  await publish('leave.decided', {
    actorId: actor.id,
    userId: decided.user.id,
    request: { id, leaveType: decided.leaveType.name, startDate: decided.startDate, endDate: decided.endDate, status: decision, note },
  });
  return decided;
}

export async function cancelLeave(actor: AuthUser, id: number) {
  await serializableTransaction(async (tx) => {
    const request = await tx.leaveRequest.findUnique({
      where: { id },
      select: { userId: true, status: true, leaveTypeId: true, startDate: true, days: true },
    });
    if (!request || !canSee(actor, request.userId, await managerIdOf(tx, request.userId))) throw notFound('Leave request not found');
    if (request.userId !== actor.id) throw forbidden('Only the person who requested the leave can cancel it');

    const notStartedYet = request.startDate > startOfTodayUtc();
    if (request.status === 'APPROVED' && notStartedYet) {
      // Give the days back
      await tx.leaveBalance.update({
        where: {
          userId_leaveTypeId_year: { userId: request.userId, leaveTypeId: request.leaveTypeId, year: request.startDate.getUTCFullYear() },
        },
        data: { used: { decrement: request.days } },
      });
    } else if (request.status !== 'PENDING') {
      throw err(409, 'CANNOT_CANCEL', 'Only pending requests, or approved leave that has not started yet, can be cancelled');
    }
    await tx.leaveRequest.update({ where: { id }, data: { status: 'CANCELLED' } });
  });
  return getLeaveRequest(actor, id);
}

// Balances of one person for one year, for every leave type (read-only:
// types never used yet show their full allowance).
export async function getBalances(actor: AuthUser, { userId, year }: { userId?: number; year?: number }) {
  const targetId = userId ?? actor.id;
  const targetYear = year ?? startOfTodayUtc().getUTCFullYear();
  if (targetId !== actor.id) {
    const user = await prisma.user.findUnique({ where: { id: targetId }, select: { id: true } });
    // Only the person, their manager or an admin; others get the same 404 as a missing user
    if (!user || !canSee(actor, targetId, await managerIdOf(prisma, targetId))) throw notFound('User not found');
  }

  const [types, rows, pending] = await prisma.$transaction(
    [
      prisma.leaveType.findMany({ orderBy: { name: 'asc' } }),
      prisma.leaveBalance.findMany({ where: { userId: targetId, year: targetYear } }),
      prisma.leaveRequest.groupBy({
        by: ['leaveTypeId'],
        where: { userId: targetId, status: 'PENDING', startDate: yearRange(targetYear) },
        _sum: { days: true },
        orderBy: { leaveTypeId: 'asc' },
      }),
    ],
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );

  return types.map((type) => {
    const row = rows.find((r) => r.leaveTypeId === type.id);
    const total = row?.total ?? type.yearlyAllowance;
    const used = row?.used ?? 0;
    const reserved = pending.find((p) => p.leaveTypeId === type.id)?._sum.days ?? 0;
    return {
      leaveType: { id: type.id, name: type.name },
      year: targetYear,
      total,
      used,
      pending: reserved,
      available: total - used - reserved,
    };
  });
}

// Which of these users are on APPROVED leave on `date` (default: today).
// "On leave" is DERIVED from the data, never a field someone must remember to update.
export async function usersOnLeave(userIds: number[], date = startOfTodayUtc()): Promise<Set<number>> {
  if (userIds.length === 0) return new Set();
  const rows = await prisma.leaveRequest.findMany({
    where: { userId: { in: userIds }, status: 'APPROVED', startDate: { lte: date }, endDate: { gte: date } },
    select: { userId: true },
  });
  return new Set(rows.map((r) => r.userId));
}

// Approved leave of one person that overlaps [from, to]: DATES ONLY.
// The leave type and reason are private (e.g. sick leave) and never returned here.
export function approvedLeaveBetween(userId: number, from: Date, to: Date) {
  return prisma.leaveRequest.findMany({
    where: { userId, status: 'APPROVED', startDate: { lte: to }, endDate: { gte: from } },
    select: { startDate: true, endDate: true },
    orderBy: { startDate: 'asc' },
  });
}

// Everyone with approved leave overlapping [from, to] (for "Out this week"), dates only
export function peopleOutBetween(from: Date, to: Date, take = 20) {
  return prisma.leaveRequest.findMany({
    where: { status: 'APPROVED', startDate: { lte: to }, endDate: { gte: from } },
    select: { startDate: true, endDate: true, user: { select: userSummaryFields } },
    orderBy: [{ startDate: 'asc' }, { id: 'asc' }],
    take,
  });
}
