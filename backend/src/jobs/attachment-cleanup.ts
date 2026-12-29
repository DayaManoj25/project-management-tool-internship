import fs from 'node:fs/promises';
import path from 'node:path';
import { prisma } from '../db/prisma';
import { ensureUploadDirs, filesDir, isStorageKey, tmpDir } from '../modules/attachments/storage';

// ATTACHMENT CLEANUP (daily): delete files on disk that no attachment row
// points to any more. They appear when:
//  - a task is deleted: its attachment ROWS go with it (ON DELETE CASCADE),
//    but a database can't delete files
//  - the server stopped between "file stored" and "row saved"
//  - an upload was abandoned halfway (left in tmp/)
//
// Only files older than an hour are touched, so an upload that is being saved
// right now is never deleted out from under it.
const GRACE_MS = 60 * 60 * 1000;

export async function runAttachmentCleanup(now = new Date()) {
  ensureUploadDirs();
  const cutoff = now.getTime() - GRACE_MS;
  const isOld = async (file: string) => (await fs.stat(file)).mtimeMs < cutoff;

  const stored = await fs.readdir(filesDir());
  const known = new Set(
    (await prisma.attachment.findMany({ where: { storageKey: { in: stored.filter(isStorageKey) } }, select: { storageKey: true } })).map(
      (a) => a.storageKey,
    ),
  );
  let removedOrphans = 0;
  for (const name of stored) {
    const file = path.join(filesDir(), name);
    if (!known.has(name) && (await isOld(file))) {
      await fs.rm(file, { force: true });
      removedOrphans += 1;
    }
  }

  let removedTemp = 0;
  for (const name of await fs.readdir(tmpDir())) {
    const file = path.join(tmpDir(), name);
    if (await isOld(file)) {
      await fs.rm(file, { force: true });
      removedTemp += 1;
    }
  }
  return { filesChecked: stored.length, removedOrphans, removedTemp };
}
