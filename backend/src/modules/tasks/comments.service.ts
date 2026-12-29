import { prisma } from '../../db/prisma';
import { serializableTransaction } from '../../db/transaction';
import { publish } from '../../events/bus';
import { logActivity } from '../activity/activity.service';
import type { Prisma } from '../../generated/prisma/client';
import { forbidden, notFound } from '../../lib/errors';
import type { AuthUser } from '../../middleware/authenticate';
import { assertProjectWritable, canPerform } from '../projects/project.permissions';
import { commentFields } from './task.fields';
import { assertTaskPermission } from './task.permissions';

// Comments on a task.
//   read   : anyone who can see the project
//   write  : anyone who can work on tasks (task:write)
//   edit   : ONLY the author (nobody may put words in someone else's mouth,
//            not even an admin)
//   delete : the author, or a project owner / admin (moderation)

// The comment must belong to THIS task: /tasks/1/comments/99 where comment 99
// is on task 2 -> 404, so you can't reach a comment through a task you can see.
async function findCommentOnTask(tx: Prisma.TransactionClient, taskId: number, commentId: number) {
  const comment = await tx.comment.findFirst({ where: { id: commentId, taskId }, select: { userId: true } });
  if (!comment) {
    throw notFound('Comment not found');
  }
  return comment;
}

export async function listComments(user: AuthUser, taskId: number) {
  await assertTaskPermission(user, taskId, 'view');
  return prisma.comment.findMany({
    where: { taskId },
    select: commentFields,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], // oldest first, like a chat
  });
}

export async function addComment(user: AuthUser, taskId: number, body: string) {
  const { comment, task } = await serializableTransaction(async (tx) => {
    const { projectStatus } = await assertTaskPermission(user, taskId, 'write', tx);
    assertProjectWritable(projectStatus);
    const task = await tx.task.findUniqueOrThrow({
      where: { id: taskId },
      select: { id: true, title: true, projectId: true, assigneeId: true, reporterId: true },
    });
    const comment = await tx.comment.create({ data: { taskId, userId: user.id, body }, select: commentFields });
    await logActivity(tx, {
      actorId: user.id,
      action: 'comment.added',
      entityType: 'comment',
      entityId: comment.id,
      projectId: task.projectId,
      taskId,
      metadata: { taskTitle: task.title, excerpt: body.slice(0, 140) },
    });
    return { comment, task };
  });
  // After commit: subscribers react (notifications for @mentions, the assignee...)
  await publish('comment.added', { actorId: user.id, comment: { id: comment.id, body }, task });
  return comment;
}

export function editComment(user: AuthUser, taskId: number, commentId: number, body: string) {
  return serializableTransaction(async (tx) => {
    const { projectStatus } = await assertTaskPermission(user, taskId, 'write', tx);
    const comment = await findCommentOnTask(tx, taskId, commentId);
    if (comment.userId !== user.id) {
      throw forbidden('Only the author can edit a comment');
    }
    assertProjectWritable(projectStatus);
    return tx.comment.update({ where: { id: commentId }, data: { body }, select: commentFields });
  });
}

export function deleteComment(user: AuthUser, taskId: number, commentId: number) {
  return serializableTransaction(async (tx) => {
    const { projectStatus, projectRole } = await assertTaskPermission(user, taskId, 'view', tx);
    const comment = await findCommentOnTask(tx, taskId, commentId);
    const isAuthor = comment.userId === user.id && canPerform(user, projectRole, 'task:write');
    if (!isAuthor && !canPerform(user, projectRole, 'comment:moderate')) {
      throw forbidden('Only the author, a project owner or an admin can delete this comment');
    }
    assertProjectWritable(projectStatus);
    await tx.comment.delete({ where: { id: commentId } });
    const task = await tx.task.findUniqueOrThrow({ where: { id: taskId }, select: { title: true, projectId: true } });
    await logActivity(tx, {
      actorId: user.id,
      action: 'comment.deleted',
      entityType: 'comment',
      entityId: commentId,
      projectId: task.projectId,
      taskId,
      metadata: { taskTitle: task.title },
    });
  });
}
