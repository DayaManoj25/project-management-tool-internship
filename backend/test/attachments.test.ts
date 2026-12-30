import fs from 'node:fs/promises';
import path from 'node:path';
import request from 'supertest';
import { createApp } from '../src/app';
import { env } from '../src/config/env';
import { prisma } from '../src/db/prisma';
import { subscribe } from '../src/events/bus';
import type { Role } from '../src/generated/prisma/client';
import { runAttachmentCleanup } from '../src/jobs/attachment-cleanup';
import { filesDir, tmpDir } from '../src/modules/attachments/storage';
import { authHeader, createUser, resetDatabase } from './helpers';

// FILE ATTACHMENTS: who may upload/download/delete, which files are accepted
// (by CONTENT, not just by name), size limits, safe download headers, and
// that files on disk never outlive their rows.

const app = createApp();

beforeEach(async () => {
  await resetDatabase();
  await fs.rm(filesDir(), { recursive: true, force: true });
  await fs.rm(tmpDir(), { recursive: true, force: true });
  await fs.mkdir(filesDir(), { recursive: true });
  await fs.mkdir(tmpDir(), { recursive: true });
});
afterAll(() => prisma.$disconnect());

type U = { id: number; role: Role };
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest of a tiny png')]);
const PDF = Buffer.from('%PDF-1.7\n%âãÏÓ\n1 0 obj');

const upload = (user: U, taskId: number, content: Buffer, filename: string) =>
  request(app).post(`/api/v1/tasks/${taskId}/attachments`).set('Authorization', authHeader(user)).attach('file', content, filename);
const download = (user: U, taskId: number, id: number) =>
  request(app)
    .get(`/api/v1/tasks/${taskId}/attachments/${id}`)
    .set('Authorization', authHeader(user))
    .buffer(true)
    .parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => done(null, Buffer.concat(chunks)));
    });
const storedFiles = () => fs.readdir(filesDir());
const tmpFiles = () => fs.readdir(tmpDir());

// Project "Website": Maya (owner), Leo and Priya (members). Zara is outside.
async function seed() {
  const maya = await createUser({ name: 'Maya Owner', email: 'maya@teamflow.example', role: 'MANAGER' });
  const leo = await createUser({ name: 'Leo Dev', email: 'leo@teamflow.example' });
  const priya = await createUser({ name: 'Priya Dev', email: 'priya@teamflow.example' });
  const zara = await createUser({ name: 'Zara Outside', email: 'zara@teamflow.example' });
  const workspace = await prisma.workspace.create({ data: { name: 'Engineering', ownerId: maya.id } });
  const project = await prisma.project.create({
    data: {
      name: 'Website',
      workspaceId: workspace.id,
      members: { create: [{ userId: maya.id, projectRole: 'OWNER' }, { userId: leo.id }, { userId: priya.id }] },
    },
  });
  const task = await prisma.task.create({ data: { projectId: project.id, title: 'Fix login', position: 1000, reporterId: maya.id } });
  const other = await prisma.task.create({ data: { projectId: project.id, title: 'Other', position: 2000, reporterId: maya.id } });
  return { maya, leo, priya, zara, project, task, other };
}

describe('uploading', () => {
  it('stores the file under a random name, records it, and logs it in the history', async () => {
    const { leo, project, task } = await seed();
    const changes: string[] = [];
    const stop = subscribe('project.changed', ({ kind }) => void changes.push(kind));
    let res;
    try {
      res = await upload(leo, task.id, PNG, 'Résumé screenshot.png');
    } finally {
      stop();
    }

    expect(res.status).toBe(201);
    expect(res.body.attachment).toEqual(
      expect.objectContaining({
        filename: 'Résumé screenshot.png',
        mimeType: 'image/png',
        size: PNG.length,
        uploadedBy: expect.objectContaining({ id: leo.id }),
      }),
    );
    const row = await prisma.attachment.findUniqueOrThrow({ where: { id: res.body.attachment.id } });
    expect(row.storageKey).toMatch(/^[0-9a-f-]{36}$/); // a UUID, not the user's file name
    expect(await fs.readFile(path.join(filesDir(), row.storageKey))).toEqual(PNG);
    expect(await tmpFiles()).toEqual([]); // nothing left behind
    expect(changes).toEqual(['attachment.added']); // live update for open boards
    expect(
      await prisma.activityLog.findFirst({ where: { action: 'attachment.added' }, select: { projectId: true, metadata: true } }),
    ).toEqual({
      projectId: project.id,
      metadata: { taskTitle: 'Fix login', filename: 'Résumé screenshot.png', size: PNG.length },
    });

    const list = await request(app).get(`/api/v1/tasks/${task.id}/attachments`).set('Authorization', authHeader(leo));
    expect(list.body.attachments.map((a: { filename: string }) => a.filename)).toEqual(['Résumé screenshot.png']);
    const cards = await request(app).get(`/api/v1/projects/${project.id}/tasks`).set('Authorization', authHeader(leo));
    expect(cards.body.tasks.find((t: { id: number }) => t.id === task.id)._count.attachments).toBe(1);
  });

  it('ignores any path in the file name (no "../" tricks)', async () => {
    const { leo, task } = await seed();
    const res = await upload(leo, task.id, PNG, '../../../etc/passwd.png');
    expect(res.status).toBe(201);
    expect(res.body.attachment.filename).toBe('passwd.png');
    expect((await storedFiles())[0]).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('checks what the file really is, not just its name', async () => {
    const { leo, task } = await seed();
    const refused = [
      [Buffer.from('<script>alert(1)</script>'), 'cat.png'], // HTML pretending to be a picture
      [Buffer.from('<html><script>alert(1)</script></html>'), 'page.html'], // not an allowed type at all
      [Buffer.from('<svg onload="alert(1)"/>'), 'logo.svg'], // SVG can carry scripts
      [Buffer.from([0x4d, 0x5a, 0x90, 0x00]), 'notes.txt'], // a program (MZ header, NUL bytes) named .txt
      [PNG, 'no-extension'],
    ] as const;
    for (const [content, name] of refused) {
      const res = await upload(leo, task.id, content, name);
      expect([name, res.status, res.body.error?.code]).toEqual([name, 415, 'UNSUPPORTED_FILE_TYPE']);
    }
    expect((await upload(leo, task.id, PDF, 'Spec.PDF')).status).toBe(201); // case doesn't matter
    expect((await upload(leo, task.id, Buffer.from('Ünïcödé notes'), 'notes.md')).status).toBe(201);
    expect(await prisma.attachment.count()).toBe(2);
    expect(await storedFiles()).toHaveLength(2);
    expect(await tmpFiles()).toEqual([]); // refused files were deleted
  });

  it('refuses files over 10 MB, empty files and requests without a file', async () => {
    const { leo, task } = await seed();
    const big = Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]);
    const tooBig = await upload(leo, task.id, big, 'huge.png');
    expect([tooBig.status, tooBig.body.error.code]).toEqual([413, 'FILE_TOO_LARGE']);
    expect((await upload(leo, task.id, Buffer.alloc(0), 'empty.txt')).status).toBe(400);
    const noFile = await request(app)
      .post(`/api/v1/tasks/${task.id}/attachments`)
      .set('Authorization', authHeader(leo))
      .field('note', 'hi');
    expect(noFile.status).toBe(400);
    expect(await prisma.attachment.count()).toBe(0);
    expect(await tmpFiles()).toEqual([]);
  });

  it('allows at most 20 files per task', async () => {
    const { leo, task } = await seed();
    await prisma.attachment.createMany({
      data: Array.from({ length: 20 }, (_, i) => ({
        taskId: task.id,
        filename: `f${i}.txt`,
        storageKey: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        mimeType: 'text/plain',
        size: 1,
        uploadedById: leo.id,
      })),
    });
    const res = await upload(leo, task.id, PNG, 'one-more.png');
    expect([res.status, res.body.error.code]).toEqual([409, 'TOO_MANY_ATTACHMENTS']);
  });

  it('refuses uploads once all attachments together reach the storage limit', async () => {
    const { leo, task, other } = await seed();
    const limit = env.UPLOAD_TOTAL_LIMIT_MB * 1024 * 1024;
    const row = { taskId: other.id, filename: 'big.zip', storageKey: '00000000-0000-4000-8000-000000000001', mimeType: 'application/zip' };
    const { id } = await prisma.attachment.create({ data: { ...row, size: limit - 1 } });
    expect((await upload(leo, task.id, PNG, 'fits.png')).status).toBe(201);
    const res = await upload(leo, task.id, PNG, 'too-much.png');
    expect([res.status, res.body.error.code]).toEqual([507, 'STORAGE_FULL']);
    await prisma.attachment.delete({ where: { id } }); // space again
    expect((await upload(leo, task.id, PNG, 'fits-again.png')).status).toBe(201);
  });

  it('only project members can upload, and not into an archived project', async () => {
    const { zara, maya, project, task } = await seed();
    expect((await upload(zara, task.id, PNG, 'a.png')).status).toBe(404); // can't even see the task
    // Refused BEFORE the file is read: an outsider's bad file gets 404, not
    // 415 ("we looked at your file") or 413 ("we received 10 MB of it")
    expect((await upload(zara, task.id, Buffer.from('<html>'), 'page.html')).status).toBe(404);
    expect((await upload(zara, task.id, Buffer.concat([PNG, Buffer.alloc(10 * 1024 * 1024)]), 'huge.png')).status).toBe(404);
    await prisma.project.update({ where: { id: project.id }, data: { status: 'ARCHIVED' } });
    expect((await upload(maya, task.id, PNG, 'a.png')).status).toBe(409);
    expect(await storedFiles()).toEqual([]);
    expect(await tmpFiles()).toEqual([]);
  });
});

describe('downloading', () => {
  it('sends the bytes with safe headers: our detected type, always "save as", no scripts', async () => {
    const { leo, priya, task } = await seed();
    const { id } = (await upload(leo, task.id, PDF, 'Q3 plan – final.pdf')).body.attachment;

    const res = await download(priya, task.id, id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual(PDF);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.headers['content-disposition']).toBe(
      `attachment; filename="Q3 plan _ final.pdf"; filename*=UTF-8''Q3%20plan%20%E2%80%93%20final.pdf`,
    );
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('stores and sends the type found in the bytes, not the one the browser claimed', async () => {
    const { leo, task } = await seed();
    const res = await request(app)
      .post(`/api/v1/tasks/${task.id}/attachments`)
      .set('Authorization', authHeader(leo))
      .attach('file', PDF, { filename: 'Spec.pdf', contentType: 'text/html' }); // a lying browser
    expect(res.body.attachment.mimeType).toBe('application/pdf');
    expect((await download(leo, task.id, res.body.attachment.id)).headers['content-type']).toBe('application/pdf');
  });

  it("is 404 for outsiders, and through a task the file doesn't belong to", async () => {
    const { leo, zara, task, other } = await seed();
    const { id } = (await upload(leo, task.id, PNG, 'a.png')).body.attachment;
    expect((await download(zara, task.id, id)).status).toBe(404);
    expect((await request(app).get(`/api/v1/tasks/${task.id}/attachments`).set('Authorization', authHeader(zara))).status).toBe(404);
    expect((await download(leo, other.id, id)).status).toBe(404); // right file id, wrong task
  });
});

describe('deleting', () => {
  it('the uploader or a project owner may delete; the file leaves the disk too', async () => {
    const { maya, leo, priya, task } = await seed();
    const first = (await upload(leo, task.id, PNG, 'a.png')).body.attachment.id;
    const second = (await upload(leo, task.id, PDF, 'b.pdf')).body.attachment.id;
    const del = (user: U, id: number) =>
      request(app).delete(`/api/v1/tasks/${task.id}/attachments/${id}`).set('Authorization', authHeader(user));

    expect((await del(priya, first)).status).toBe(403); // another member's file
    expect((await del(leo, first)).status).toBe(204); // the uploader
    expect((await del(maya, second)).status).toBe(204); // the project owner (moderation)
    expect(await prisma.attachment.count()).toBe(0);
    expect(await storedFiles()).toEqual([]);
    expect(await prisma.activityLog.count({ where: { action: 'attachment.deleted' } })).toBe(2);
  });

  it("deleting a task deletes its (and its subtasks') files right away", async () => {
    const { maya, leo, project, task } = await seed();
    const sub = await prisma.task.create({
      data: { projectId: project.id, parentTaskId: task.id, title: 'Sub', position: 1000, reporterId: maya.id },
    });
    await upload(leo, task.id, PNG, 'a.png');
    await upload(leo, sub.id, PDF, 'b.pdf');
    expect(await storedFiles()).toHaveLength(2);

    expect((await request(app).delete(`/api/v1/tasks/${task.id}`).set('Authorization', authHeader(maya))).status).toBe(204);
    expect(await storedFiles()).toEqual([]);
  });
});

describe('cleanup job', () => {
  it('deletes old files no row points to, and abandoned uploads; keeps everything else', async () => {
    const { leo, task } = await seed();
    const { id } = (await upload(leo, task.id, PNG, 'kept.png')).body.attachment;
    const kept = (await prisma.attachment.findUniqueOrThrow({ where: { id } })).storageKey;
    const orphanOld = '11111111-1111-4111-8111-111111111111';
    const orphanNew = '22222222-2222-4222-8222-222222222222'; // maybe being saved right now
    for (const key of [orphanOld, orphanNew]) await fs.writeFile(path.join(filesDir(), key), 'x');
    await fs.writeFile(path.join(tmpDir(), 'abandoned'), 'x');
    const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
    for (const file of [path.join(filesDir(), orphanOld), path.join(filesDir(), kept), path.join(tmpDir(), 'abandoned')]) {
      await fs.utimes(file, twoHoursAgo, twoHoursAgo);
    }

    expect(await runAttachmentCleanup()).toEqual({ filesChecked: 3, removedOrphans: 1, removedTemp: 1 });
    expect((await storedFiles()).sort()).toEqual([kept, orphanNew].sort());
    expect(await tmpFiles()).toEqual([]);
  });
});
