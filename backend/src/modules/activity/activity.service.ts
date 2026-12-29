import { prisma } from '../../db/prisma';
import { Prisma } from '../../generated/prisma/client';
import { pageToSkipTake } from '../../lib/schemas';
import type { AuthUser } from '../../middleware/authenticate';
import { userSummaryFields } from '../tasks/task.fields';

// ACTIVITY LOG: who changed what, and when, per project and per task.

export type ActivityAction =
  | 'project.created'
  | 'project.updated'
  | 'project.archived'
  | 'project.unarchived'
  | 'member.added'
  | 'member.role_changed'
  | 'member.removed'
  | 'task.created'
  | 'task.updated'
  | 'task.moved'
  | 'task.deleted'
  | 'comment.added'
  | 'comment.deleted'
  | 'attachment.added'
  | 'attachment.deleted';

export interface ActivityEntry {
  actorId: number;
  action: ActivityAction;
  entityType: 'project' | 'member' | 'task' | 'comment' | 'attachment';
  entityId: number;
  projectId: number;
  taskId?: number | null;
  metadata?: Prisma.InputJsonObject;
}

// Called by services INSIDE their transaction (pass `tx`): if the change rolls
// back (or is retried after a conflict), so does its history entry.
export function logActivity(tx: Prisma.TransactionClient, entry: ActivityEntry) {
  return tx.activityLog.create({ data: { ...entry, taskId: entry.taskId ?? null, metadata: entry.metadata ?? {} } });
}

const activityFields = {
  id: true,
  action: true,
  entityType: true,
  entityId: true,
  projectId: true,
  taskId: true,
  metadata: true,
  createdAt: true,
  actor: { select: userSummaryFields },
  project: { select: { id: true, name: true } },
} satisfies Prisma.ActivityLogSelect;

// Newest first, one page at a time
async function listActivity(where: Prisma.ActivityLogWhereInput, page: number, pageSize: number) {
  const [activity, total] = await prisma.$transaction(
    [
      prisma.activityLog.findMany({
        where,
        select: activityFields,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        ...pageToSkipTake(page, pageSize),
      }),
      prisma.activityLog.count({ where }),
    ],
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
  return { activity, page, pageSize, total };
}

// Access is checked by the caller (project / task permission) before this runs
export const projectActivity = (projectId: number, page: number, pageSize: number) => listActivity({ projectId }, page, pageSize);
export const taskActivity = (taskId: number, page: number, pageSize: number) => listActivity({ taskId }, page, pageSize);

// GET /activity: everything in the projects I'm a member of (admins: all)
export const myActivity = (user: AuthUser, page: number, pageSize: number) =>
  listActivity(user.role === 'ADMIN' ? {} : { project: { members: { some: { userId: user.id } } } }, page, pageSize);
