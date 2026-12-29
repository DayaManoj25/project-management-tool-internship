import { prisma } from '../../db/prisma';
import { publish, subscribe } from '../../events/bus';
import { Prisma } from '../../generated/prisma/client';
import { notFound } from '../../lib/errors';
import { pageToSkipTake } from '../../lib/schemas';
import type { AuthUser } from '../../middleware/authenticate';
import { extractMentions, handleOf } from './mentions';

// NOTIFICATIONS: created by event SUBSCRIBERS after a change is saved.
// The services that cause them (tasks, comments, leave) don't know about
// notifications at all: they only publish events (see events/bus.ts).
//
// Rules:
//  - nobody is notified about their OWN action
//  - one person gets at most one notification per event (a mentioned
//    assignee gets the mention, not also "comment on your task")

export type NewNotification = { userId: number; type: string; payload: Prisma.InputJsonObject; dedupeKey?: string };

async function actorSummary(actorId: number) {
  return prisma.user.findUniqueOrThrow({ where: { id: actorId }, select: { id: true, name: true } });
}

// Saves notifications, then announces who got one (live updates push it to
// their open tabs right away). Used by the event subscribers below AND by the
// background jobs (src/jobs).
//
// skipDuplicates + dedupeKey: a notification whose key already exists is
// silently skipped (ON CONFLICT DO NOTHING), and only the ones really created
// are announced. Returns how many were created.
export async function createNotifications(list: NewNotification[]): Promise<number> {
  if (!list.length) return 0;
  const created = await prisma.notification.createManyAndReturn({ data: list, skipDuplicates: true, select: { userId: true } });
  if (created.length) await publish('notifications.changed', { userIds: [...new Set(created.map((n) => n.userId))] });
  return created.length;
}
const save = createNotifications;

let registered = false;

// Called once by createApp(); calling it again does nothing (tests build
// many apps and must not get every notification twice)
export function registerNotificationSubscribers() {
  if (registered) return;
  registered = true;

  subscribe('task.assigned', async ({ actorId, assigneeId, task }) => {
    if (assigneeId === actorId) return; // assigned yourself: no news
    await save([
      {
        userId: assigneeId,
        type: 'task.assigned',
        payload: { taskId: task.id, projectId: task.projectId, title: task.title, actor: await actorSummary(actorId) },
      },
    ]);
  });

  subscribe('comment.added', async ({ actorId, comment, task }) => {
    const handles = extractMentions(comment.body);
    // Only people who can SEE the task (project members) can be mentioned
    const mentioned = handles.length
      ? await prisma.user.findMany({
          where: {
            OR: handles.map((h) => ({ email: { startsWith: `${h}@`, mode: 'insensitive' as const } })),
            projectMembers: { some: { projectId: task.projectId } },
          },
          select: { id: true, email: true },
        })
      : [];
    const mentionedIds = new Set(mentioned.filter((u) => handles.includes(handleOf(u.email))).map((u) => u.id));
    mentionedIds.delete(actorId);

    const actor = await actorSummary(actorId);
    const payload = { taskId: task.id, projectId: task.projectId, title: task.title, excerpt: comment.body.slice(0, 140), actor };
    const list: NewNotification[] = [...mentionedIds].map((userId) => ({ userId, type: 'comment.mention', payload }));
    // The assignee hears about comments on their task, unless they wrote it or were mentioned
    if (task.assigneeId && task.assigneeId !== actorId && !mentionedIds.has(task.assigneeId)) {
      list.push({ userId: task.assigneeId, type: 'comment.on_your_task', payload });
    }
    await save(list);
  });

  subscribe('leave.requested', async ({ actorId, managerId, request }) => {
    if (!managerId || managerId === actorId) return; // nobody to ask (admins see it in their inbox)
    await save([
      {
        userId: managerId,
        type: 'leave.requested',
        payload: {
          requestId: request.id,
          leaveType: request.leaveType,
          startDate: request.startDate.toISOString(),
          endDate: request.endDate.toISOString(),
          days: request.days,
          actor: await actorSummary(actorId),
        },
      },
    ]);
  });

  subscribe('leave.decided', async ({ actorId, userId, request }) => {
    if (userId === actorId) return;
    await save([
      {
        userId,
        type: request.status === 'APPROVED' ? 'leave.approved' : 'leave.rejected',
        payload: {
          requestId: request.id,
          leaveType: request.leaveType,
          startDate: request.startDate.toISOString(),
          endDate: request.endDate.toISOString(),
          note: request.note,
          actor: await actorSummary(actorId),
        },
      },
    ]);
  });
}

// ---- API ----

export async function listNotifications(
  user: AuthUser,
  { unreadOnly, page, pageSize }: { unreadOnly: boolean; page: number; pageSize: number },
) {
  const where: Prisma.NotificationWhereInput = { userId: user.id, ...(unreadOnly && { read: false }) };
  const [notifications, total, unreadCount] = await prisma.$transaction(
    [
      prisma.notification.findMany({
        where,
        select: { id: true, type: true, payload: true, read: true, createdAt: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageToSkipTake(page, pageSize),
      }),
      prisma.notification.count({ where }),
      prisma.notification.count({ where: { userId: user.id, read: false } }),
    ],
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
  return { notifications, unreadCount, page, pageSize, total };
}

// Only your own: someone else's notification id answers 404 like a missing one
export async function markRead(user: AuthUser, id: number) {
  const { count } = await prisma.notification.updateMany({ where: { id, userId: user.id }, data: { read: true } });
  if (count === 0) throw notFound('Notification not found');
  // Their OTHER open tabs update the unread count too
  await publish('notifications.changed', { userIds: [user.id] });
}

export async function markAllRead(user: AuthUser) {
  const { count } = await prisma.notification.updateMany({ where: { userId: user.id, read: false }, data: { read: true } });
  if (count > 0) await publish('notifications.changed', { userIds: [user.id] });
  return { updated: count };
}
