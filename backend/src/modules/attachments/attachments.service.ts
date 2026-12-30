import fs from 'node:fs/promises';
import { env } from '../../config/env';
import { prisma } from '../../db/prisma';
import { serializableTransaction } from '../../db/transaction';
import { publish } from '../../events/bus';
import type { Prisma } from '../../generated/prisma/client';
import { AppError, forbidden, notFound } from '../../lib/errors';
import type { AuthUser } from '../../middleware/authenticate';
import { logActivity } from '../activity/activity.service';
import { assertProjectWritable, canPerform } from '../projects/project.permissions';
import { userSummaryFields } from '../tasks/task.fields';
import { assertTaskPermission } from '../tasks/task.permissions';
import { moveIntoStorage, removeFile, storedPath } from './storage';

// FILE ATTACHMENTS on tasks.
//   see / download : anyone who can see the project
//   upload         : anyone who can work on tasks (task:write), project not archived
//   delete         : the uploader, or a project owner / admin (same moderators as comments)

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB (Nginx allows a bit more for the form overhead)
export const MAX_ATTACHMENTS_PER_TASK = 20; // a task is not a file server

export const attachmentFields = {
  id: true,
  filename: true,
  mimeType: true,
  size: true,
  createdAt: true,
  uploadedBy: { select: userSummaryFields },
} satisfies Prisma.AttachmentSelect;

export async function listAttachments(user: AuthUser, taskId: number) {
  await assertTaskPermission(user, taskId, 'view');
  return prisma.attachment.findMany({ where: { taskId }, select: attachmentFields, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
}

async function assertStorageLeft(db: Prisma.TransactionClient) {
  const { _sum } = await db.attachment.aggregate({ _sum: { size: true } });
  if ((_sum.size ?? 0) >= env.UPLOAD_TOTAL_LIMIT_MB * 1024 * 1024) {
    throw new AppError(507, 'STORAGE_FULL', 'No storage left for attachments; delete some files first');
  }
}

async function assertRoomForOneMore(db: Prisma.TransactionClient, taskId: number) {
  if ((await db.attachment.count({ where: { taskId } })) >= MAX_ATTACHMENTS_PER_TASK) {
    throw new AppError(409, 'TOO_MANY_ATTACHMENTS', `A task can have at most ${MAX_ATTACHMENTS_PER_TASK} attachments`);
  }
}

// Runs BEFORE the upload is read: someone who may not upload is refused
// without us receiving (and storing) their file first.
export async function assertCanUpload(user: AuthUser, taskId: number) {
  const { projectStatus } = await assertTaskPermission(user, taskId, 'write');
  assertProjectWritable(projectStatus);
  await assertRoomForOneMore(prisma, taskId);
  await assertStorageLeft(prisma);
}

// The file is already checked (type, size) and waiting in tmp/.
// Order: move the file into storage FIRST, then save the row. If saving
// fails, delete the file again. So a row never points to a missing file; at
// worst (a crash right between the two) a file has no row, and the daily
// cleanup job deletes it.
export async function addAttachment(
  user: AuthUser,
  taskId: number,
  file: { tmpPath: string; filename: string; mimeType: string; size: number },
) {
  const storageKey = await moveIntoStorage(file.tmpPath);
  try {
    const { attachment, projectId } = await serializableTransaction(async (tx) => {
      // Checked again inside the transaction: things may have changed while the file was uploading
      const { task, projectStatus } = await assertTaskPermission(user, taskId, 'write', tx);
      assertProjectWritable(projectStatus);
      await assertRoomForOneMore(tx, taskId);
      const attachment = await tx.attachment.create({
        data: { taskId, filename: file.filename, storageKey, mimeType: file.mimeType, size: file.size, uploadedById: user.id },
        select: attachmentFields,
      });
      const { title } = await tx.task.findUniqueOrThrow({ where: { id: taskId }, select: { title: true } });
      await logActivity(tx, {
        actorId: user.id,
        action: 'attachment.added',
        entityType: 'attachment',
        entityId: attachment.id,
        projectId: task.projectId,
        taskId,
        metadata: { taskTitle: title, filename: file.filename, size: file.size },
      });
      return { attachment, projectId: task.projectId };
    });
    await publish('project.changed', { actorId: user.id, projectId, taskId, kind: 'attachment.added' });
    return attachment;
  } catch (err) {
    await removeFile(storedPath(storageKey));
    throw err;
  }
}

// The attachment must belong to THIS task (same rule as comments): no
// reaching a file through a task you happen to be able to see.
async function findOnTask(db: Prisma.TransactionClient, taskId: number, attachmentId: number) {
  const attachment = await db.attachment.findFirst({
    where: { id: attachmentId, taskId },
    select: { id: true, filename: true, storageKey: true, mimeType: true, size: true, uploadedById: true },
  });
  if (!attachment) throw notFound('Attachment not found');
  return attachment;
}

export async function getAttachmentFile(user: AuthUser, taskId: number, attachmentId: number) {
  await assertTaskPermission(user, taskId, 'view');
  const attachment = await findOnTask(prisma, taskId, attachmentId);
  const file = storedPath(attachment.storageKey);
  // The size on disk is what we'll send (Content-Length must be exact)
  const size = await fs.stat(file).then(
    (s) => s.size,
    () => {
      throw notFound('The file is missing from storage');
    },
  );
  return { ...attachment, size, path: file };
}

export async function deleteAttachment(user: AuthUser, taskId: number, attachmentId: number) {
  const { storageKey, projectId } = await serializableTransaction(async (tx) => {
    const { task, projectStatus, projectRole } = await assertTaskPermission(user, taskId, 'view', tx);
    const attachment = await findOnTask(tx, taskId, attachmentId);
    const isUploader = attachment.uploadedById === user.id && canPerform(user, projectRole, 'task:write');
    if (!isUploader && !canPerform(user, projectRole, 'comment:moderate')) {
      throw forbidden('Only the uploader, a project owner or an admin can delete this attachment');
    }
    assertProjectWritable(projectStatus);
    await tx.attachment.delete({ where: { id: attachmentId } });
    const { title } = await tx.task.findUniqueOrThrow({ where: { id: taskId }, select: { title: true } });
    await logActivity(tx, {
      actorId: user.id,
      action: 'attachment.deleted',
      entityType: 'attachment',
      entityId: attachmentId,
      projectId: task.projectId,
      taskId,
      metadata: { taskTitle: title, filename: attachment.filename },
    });
    return { storageKey: attachment.storageKey, projectId: task.projectId };
  });
  // After commit. If this fails, the row is gone anyway and the cleanup job
  // deletes the orphaned file later.
  await removeFile(storedPath(storageKey));
  await publish('project.changed', { actorId: user.id, projectId, taskId, kind: 'attachment.deleted' });
}
