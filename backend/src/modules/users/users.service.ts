import { prisma } from '../../db/prisma';
import { serializableTransaction } from '../../db/transaction';
import { Prisma, type Role } from '../../generated/prisma/client';
import { AppError, forbidden, notFound } from '../../lib/errors';
import { addDays, startOfTodayUtc } from '../../lib/dates';
import { pageToSkipTake } from '../../lib/schemas';
import type { AuthUser } from '../../middleware/authenticate';
import { approvedLeaveBetween } from '../leave/leave.service';
import { parseCalendarDate } from '../leave/working-days';
import { publicUserFields } from './user.fields';
import type { ListUsersQuery } from './users.schemas';

// The company directory: any logged-in user can list and search colleagues
// (needed later to pick task assignees and project members).
export async function listUsers({ search, role, team, page, pageSize }: ListUsersQuery) {
  const where: Prisma.UserWhereInput = {
    ...(role && { role }),
    ...(team === 'none' && { teamMembership: null }),
    ...(search && {
      // case-insensitive "contains" on name OR email (SQL: ILIKE '%maya%')
      OR: [{ name: { contains: search, mode: 'insensitive' } }, { email: { contains: search, mode: 'insensitive' } }],
    }),
  };

  // PAGINATION: return one "page" of rows plus the total count, so the
  // frontend can show "page 2 of 5".
  // REPEATABLE READ = both queries read from the SAME snapshot of the data,
  // so the total matches the rows even if someone registers in between.
  // (Postgres' default, READ COMMITTED, takes a fresh snapshot per statement.)
  const [users, total] = await prisma.$transaction(
    [
      prisma.user.findMany({
        where,
        select: publicUserFields,
        orderBy: [{ name: 'asc' }, { id: 'asc' }], // id breaks ties -> stable pages
        ...pageToSkipTake(page, pageSize),
      }),
      prisma.user.count({ where }),
    ],
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );

  return { users, page, pageSize, total };
}

// A person's tasks, for the Team Board side panel. Only tasks in projects the
// VIEWER is a member of (admins: all): the board shows everyone's NUMBERS, but
// task titles stay inside the projects people are allowed to see.
export async function getUserTasks(viewer: AuthUser, userId: number) {
  await getUser(userId); // 404 if the user doesn't exist
  return prisma.task.findMany({
    where: {
      assigneeId: userId,
      project: {
        status: 'ACTIVE',
        ...(viewer.role !== 'ADMIN' && { members: { some: { userId: viewer.id } } }),
      },
    },
    select: {
      id: true,
      title: true,
      status: true,
      priority: true,
      dueDate: true,
      parentTaskId: true,
      project: { select: { id: true, name: true } },
    },
    // unfinished work first (enum order TODO..DONE), then the most urgent due date
    orderBy: [{ status: 'asc' }, { dueDate: { sort: 'asc', nulls: 'last' } }, { id: 'asc' }],
    take: 100, // a side panel, not an export
  });
}

// When is this person away? Approved leave in a date window, DATES ONLY.
// Any logged-in user may ask (the Team Board already shows who is on leave);
// the type and reason stay private. Used to warn BEFORE assigning a task.
export async function getAvailability(userId: number, { from, to }: { from?: string; to?: string }) {
  await getUser(userId); // 404 if the user doesn't exist
  const start = from ? parseCalendarDate(from) : startOfTodayUtc();
  const end = to ? parseCalendarDate(to) : addDays(start, 30);
  if (end.getTime() - start.getTime() > 366 * 24 * 60 * 60 * 1000) {
    throw new AppError(400, 'RANGE_TOO_LONG', 'Ask for at most one year at a time');
  }
  return { from: start, to: end, leave: await approvedLeaveBetween(userId, start, end) };
}

export async function getUser(id: number) {
  const user = await prisma.user.findUnique({ where: { id }, select: publicUserFields });
  if (!user) {
    throw notFound('User not found');
  }
  return user;
}

// Admin only (enforced by requireRole('ADMIN') on the route).
export async function updateUserRole(actor: AuthUser, targetId: number, role: Role) {
  // An admin can't change their OWN role: prevents locking yourself out by
  // accident. Together with "only admins change roles", this also means the
  // admin doing the change always stays admin, so there is always >= 1 admin.
  if (actor.id === targetId) {
    throw new AppError(403, 'CANNOT_CHANGE_OWN_ROLE', 'You cannot change your own role');
  }

  // Why a SERIALIZABLE transaction (see db/transaction.ts): two admins could
  // demote EACH OTHER at the same millisecond. Each request alone looks fine
  // ("I'm still admin"), but together they would leave ZERO admins: a
  // "write skew" race. Re-checking the actor's role inside a serializable
  // transaction makes Postgres abort one of them; its automatic retry then
  // sees "you are no longer an admin" and returns 403.
  return serializableTransaction(async (tx) => {
    const actorNow = await tx.user.findUnique({ where: { id: actor.id }, select: { role: true } });
    if (actorNow?.role !== 'ADMIN') {
      throw forbidden(); // lost admin rights a moment ago
    }

    const target = await tx.user.findUnique({ where: { id: targetId }, select: { id: true } });
    if (!target) {
      throw notFound('User not found');
    }

    return tx.user.update({ where: { id: targetId }, data: { role }, select: publicUserFields });
  });
}
