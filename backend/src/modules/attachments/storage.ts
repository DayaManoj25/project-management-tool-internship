import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { sharedEnv } from '../../config/shared-env';

// WHERE UPLOADED FILES LIVE: a folder on a Docker volume (UPLOAD_DIR).
//   <UPLOAD_DIR>/tmp/    uploads in progress (multer writes here first)
//   <UPLOAD_DIR>/files/  stored files, named by a random id (the storage key)
//
// The file name on disk is NEVER built from anything the user sent: no path
// traversal ("../../etc/passwd"), no clashes between two "report.pdf"s, and
// nothing guessable. The original name is kept in the database, for display.

export const tmpDir = () => path.join(sharedEnv.UPLOAD_DIR, 'tmp');
export const filesDir = () => path.join(sharedEnv.UPLOAD_DIR, 'files');

// Create the folders (once, at startup of whoever needs them)
export function ensureUploadDirs() {
  mkdirSync(tmpDir(), { recursive: true });
  mkdirSync(filesDir(), { recursive: true });
}

const KEY = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const isStorageKey = (key: string) => KEY.test(key);

// Defence in depth: even though keys come from our own database, refuse
// anything that isn't exactly a UUID before turning it into a path.
export function storedPath(key: string): string {
  if (!isStorageKey(key)) throw new Error('Invalid storage key');
  return path.join(filesDir(), key);
}

// Read the first bytes of a file (for the type check)
export async function readHead(file: string, bytes: number): Promise<Buffer> {
  const handle = await fs.open(file, 'r');
  try {
    const buffer = Buffer.alloc(bytes);
    const { bytesRead } = await handle.read(buffer, 0, bytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

// Move an upload from tmp/ into files/ under a new random key. rename() is
// instant and atomic on the same volume: the file is either fully there or
// not at all.
export async function moveIntoStorage(tmpFile: string): Promise<string> {
  const key = randomUUID();
  await fs.rename(tmpFile, storedPath(key));
  return key;
}

// Delete quietly: a file that's already gone is fine
export async function removeFile(file: string) {
  await fs.rm(file, { force: true });
}
