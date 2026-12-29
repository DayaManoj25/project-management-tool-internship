import { prisma } from '../db/prisma';
import { Prisma } from '../generated/prisma/client';
import { addDays, startOfTodayUtc } from '../lib/dates';
import { usersOnLeave } from '../modules/leave/leave.service';
import { createNotifications } from '../modules/notifications/notifications.service';

// DAILY DIGEST (weekday mornings): one summary per person of their open tasks:
// overdue, due today, due in the next 7 days.
//
// The counting is ONE SQL query: GROUP BY assignee with COUNT(*) FILTER
// (WHERE ...), which counts several conditions in a single pass over the
// rows, instead of loading every task into Node or running a query per user.
//
// Only people with something due or overdue get one (no "you have nothing"
// noise), never people on leave today, and at most one per person per day
// (dedupe key "digest.daily:<user>:<date>").
interface DigestRow {
  userId: number;
  overdue: number;
  dueToday: number;
  dueSoon: number;
  open: number;
}

export async function runDailyDigest(now = new Date()) {
  const today = startOfTodayUtc(now);
  const inAWeek = addDays(today, 7);
  const date = today.toISOString().slice(0, 10);

  // ::date makes Postgres compare calendar days with the DATE column
  const rows = await prisma.$queryRaw<DigestRow[]>(Prisma.sql`
    SELECT t.assignee_id AS "userId",
           COUNT(*) FILTER (WHERE t.due_date < ${today}::date)::int AS "overdue",
           COUNT(*) FILTER (WHERE t.due_date = ${today}::date)::int AS "dueToday",
           COUNT(*) FILTER (WHERE t.due_date > ${today}::date AND t.due_date <= ${inAWeek}::date)::int AS "dueSoon",
           COUNT(*)::int AS "open"
    FROM tasks t
    JOIN projects p ON p.id = t.project_id
    WHERE t.assignee_id IS NOT NULL AND t.status <> 'DONE' AND p.status = 'ACTIVE'
    GROUP BY t.assignee_id
  `);
  const onLeave = await usersOnLeave(
    rows.map((r) => r.userId),
    today,
  );

  const recipients = rows.filter((r) => r.overdue + r.dueToday + r.dueSoon > 0 && !onLeave.has(r.userId));
  const created = await createNotifications(
    recipients.map(({ userId, overdue, dueToday, dueSoon, open }) => ({
      userId,
      type: 'digest.daily',
      payload: { date, overdue, dueToday, dueSoon, open },
      dedupeKey: `digest.daily:${userId}:${date}`,
    })),
  );
  return { peopleWithOpenTasks: rows.length, notified: created };
}
