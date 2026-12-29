import { prisma } from '../db/prisma';
import { createNotifications } from '../modules/notifications/notifications.service';

// LEAVE BALANCE RESET (1 January): give everyone a fresh balance for the new
// year: one row per person and leave type, total = the type's yearly
// allowance, used = 0. (No carry-over of unused days in this version.)
//
// Balances are also created "on first use" when someone requests leave for a
// year (leave.service.ts), so a row may already exist, e.g. leave booked in
// December for January. createMany + skipDuplicates (ON CONFLICT DO NOTHING)
// keeps those rows as they are and only adds the missing ones. Running the
// job twice changes nothing.
export async function runLeaveBalanceReset(now = new Date(), year = now.getUTCFullYear()) {
  const [users, types] = await Promise.all([
    prisma.user.findMany({ select: { id: true } }),
    prisma.leaveType.findMany({ select: { id: true, name: true, yearlyAllowance: true }, orderBy: { name: 'asc' } }),
  ]);

  const { count: balancesCreated } = await prisma.leaveBalance.createMany({
    data: users.flatMap((u) => types.map((t) => ({ userId: u.id, leaveTypeId: t.id, year, total: t.yearlyAllowance }))),
    skipDuplicates: true,
  });

  // "Your 2027 leave balances are ready", once per person and year
  const notified = types.length
    ? await createNotifications(
        users.map((u) => ({
          userId: u.id,
          type: 'leave.balances_ready',
          payload: { year, balances: types.map((t) => ({ leaveType: t.name, total: t.yearlyAllowance })) },
          dedupeKey: `leave.balances_ready:${u.id}:${year}`,
        })),
      )
    : 0;
  return { year, balancesCreated, notified };
}
