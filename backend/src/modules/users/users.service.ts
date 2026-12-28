import { prisma } from '../../db/prisma';
import { serializableTransaction } from '../../db/transaction';
import { Prisma, type Role } from '../../generated/prisma/client';
import { AppError, forbidden, notFound } from '../../lib/errors';
import { pageToSkipTake } from '../../lib/schemas';
import type { AuthUser } from '../../middleware/authenticate';
import { publicUserFields } from './user.fields';
import type { ListUsersQuery } from './users.schemas';

// The company directory: any logged-in user can list and search colleagues
// (needed later to pick task assignees and project members).
export async function listUsers({ search, role, page, pageSize }: ListUsersQuery) {
  const where: Prisma.UserWhereInput = {
    ...(role && { role }),
    ...(search && {
      // case-insensitive "contains" on name OR email (SQL: ILIKE '%maya%')
      OR: [
        { name: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
      ],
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
