import { prisma } from '../db/prisma';
import { startOfTodayUtc } from '../lib/dates';
import { usersOnLeave } from '../modules/leave/leave.service';
import { createNotifications } from '../modules/notifications/notifications.service';

const DAY_MS = 24 * 60 * 60 * 1000;
const day = (date: Date) => date.toISOString().slice(0, 10);

// OVERDUE ALERTS (daily): tell each assignee about their tasks that are past
// their due date and not done yet.
//
// Safe to run any number of times: the dedupe key "task.overdue:<task>:<due
// date>" means ONE alert per task per due date. Running again the same day,
// the next day, or twice at once (a retry) adds nothing. If someone moves the
// due date and misses it again, that's a new key, so a new alert.
//
// Skipped: unassigned tasks, archived projects, and people on leave today
// (they're alerted on their first day back, since the key is still unused).
export async function runOverdueAlerts(now = new Date()) {
  const today = startOfTodayUtc(now);
  const tasks = await prisma.task.findMany({
    where: { dueDate: { lt: today }, status: { not: 'DONE' }, assigneeId: { not: null }, project: { status: 'ACTIVE' } },
    select: { id: true, title: true, projectId: true, assigneeId: true, dueDate: true },
  });
  const onLeave = await usersOnLeave([...new Set(tasks.map((t) => t.assigneeId!))], today);

  const due = tasks.filter((t) => !onLeave.has(t.assigneeId!));
  const created = await createNotifications(
    due.map((t) => ({
      userId: t.assigneeId!,
      type: 'task.overdue',
      payload: {
        taskId: t.id,
        projectId: t.projectId,
        title: t.title,
        dueDate: t.dueDate!.toISOString(),
        daysOverdue: Math.round((today.getTime() - t.dueDate!.getTime()) / DAY_MS),
      },
      dedupeKey: `task.overdue:${t.id}:${day(t.dueDate!)}`,
    })),
  );
  return { overdueTasks: tasks.length, skippedOnLeave: tasks.length - due.length, notified: created };
}
