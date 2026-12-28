import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import type { Role } from '../src/generated/prisma/client';
import { authHeader, createProject, createUser, resetDatabase } from './helpers';

// INTEGRATION tests for task comments: who may read, write, edit (author only)
// and delete (author or owner/admin), and that a comment can only be reached
// through its own task.

const app = createApp();

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

type U = { id: number; role: Role };
const api = (user: U) => ({
  get: (url: string) => request(app).get(url).set('Authorization', authHeader(user)),
  post: (url: string, body: object) => request(app).post(url).set('Authorization', authHeader(user)).send(body),
  patch: (url: string, body: object) => request(app).patch(url).set('Authorization', authHeader(user)).send(body),
  delete: (url: string) => request(app).delete(url).set('Authorization', authHeader(user)),
});

// Project: Maya OWNER, Leo + Priya MEMBER. Zara outside. Ava admin.
// Task 1 has Leo's comment; task 2 has Priya's comment.
async function seedWorld() {
  const admin = await createUser({ name: 'Ava Admin', email: 'admin@teamflow.example', role: 'ADMIN' });
  const maya = await createUser({ name: 'Maya Manager', email: 'maya@teamflow.example', role: 'MANAGER' });
  const leo = await createUser({ name: 'Leo Member', email: 'leo@teamflow.example' });
  const priya = await createUser({ name: 'Priya Member', email: 'priya@teamflow.example' });
  const zara = await createUser({ name: 'Zara Member', email: 'zara@teamflow.example' });
  const project = await createProject([
    { userId: maya.id, projectRole: 'OWNER' },
    { userId: leo.id, projectRole: 'MEMBER' },
    { userId: priya.id, projectRole: 'MEMBER' },
  ]);
  const task = await prisma.task.create({ data: { projectId: project.id, reporterId: maya.id, title: 'T1', position: 1000 } });
  const otherTask = await prisma.task.create({ data: { projectId: project.id, reporterId: maya.id, title: 'T2', position: 2000 } });
  const leoComment = await prisma.comment.create({ data: { taskId: task.id, userId: leo.id, body: 'First!' } });
  const priyaComment = await prisma.comment.create({ data: { taskId: otherTask.id, userId: priya.id, body: 'On T2' } });
  return { admin, maya, leo, priya, zara, project, task, otherTask, leoComment, priyaComment };
}

const commentsUrl = (taskId: number) => `/api/v1/tasks/${taskId}/comments`;
const archive = (projectId: number) => prisma.project.update({ where: { id: projectId }, data: { status: 'ARCHIVED' } });

describe('reading and adding comments', () => {
  it('lists a task’s comments oldest first, with the author summary', async () => {
    const { priya, leo, task } = await seedWorld();
    await api(priya).post(commentsUrl(task.id), { body: 'Second' });

    const res = await api(leo).get(commentsUrl(task.id));
    expect(res.status).toBe(200);
    expect(res.body.comments.map((c: { body: string }) => c.body)).toEqual(['First!', 'Second']);
    expect(res.body.comments[0].user).toEqual({ id: leo.id, name: 'Leo Member', avatarUrl: null });
  });

  it('lets members comment (201) and hides comments from outsiders (404)', async () => {
    const { priya, zara, task } = await seedWorld();
    const res = await api(priya).post(commentsUrl(task.id), { body: '  Looks good  ' });
    expect(res.status).toBe(201);
    expect(res.body.comment).toMatchObject({ body: 'Looks good', taskId: task.id, user: { id: priya.id } });

    expect((await api(zara).get(commentsUrl(task.id))).status).toBe(404);
    expect((await api(zara).post(commentsUrl(task.id), { body: 'hi' })).status).toBe(404);
  });

  it('validates the body (400) and blocks comments in archived projects (409)', async () => {
    const { leo, project, task } = await seedWorld();
    for (const body of [{}, { body: '   ' }, { body: 'x'.repeat(5001) }]) {
      expect((await api(leo).post(commentsUrl(task.id), body)).status).toBe(400);
    }
    await archive(project.id);
    expect((await api(leo).post(commentsUrl(task.id), { body: 'hi' })).status).toBe(409);
  });
});

describe('editing comments (author only)', () => {
  it('lets the author edit their comment', async () => {
    const { leo, task, leoComment } = await seedWorld();
    const res = await api(leo).patch(`${commentsUrl(task.id)}/${leoComment.id}`, { body: 'Edited' });
    expect(res.status).toBe(200);
    expect(res.body.comment.body).toBe('Edited');
  });

  it('forbids everyone else, even the project owner and admins (403)', async () => {
    const { admin, maya, priya, task, leoComment } = await seedWorld();
    for (const user of [priya, maya, admin]) {
      const res = await api(user).patch(`${commentsUrl(task.id)}/${leoComment.id}`, { body: 'Not mine' });
      expect(res.status).toBe(403);
    }
    expect((await prisma.comment.findUnique({ where: { id: leoComment.id } }))?.body).toBe('First!');
  });

  it('only reaches a comment through its own task (404) and respects archived projects (409)', async () => {
    const { priya, leo, project, task, leoComment, priyaComment } = await seedWorld();
    // Priya's comment is on T2: addressing it through T1 must not work
    expect((await api(priya).patch(`${commentsUrl(task.id)}/${priyaComment.id}`, { body: 'x' })).status).toBe(404);

    await archive(project.id);
    expect((await api(leo).patch(`${commentsUrl(task.id)}/${leoComment.id}`, { body: 'x' })).status).toBe(409);
  });
});

describe('deleting comments (author, owner or admin)', () => {
  it('lets the author delete their comment', async () => {
    const { leo, task, leoComment } = await seedWorld();
    expect((await api(leo).delete(`${commentsUrl(task.id)}/${leoComment.id}`)).status).toBe(204);
    expect(await prisma.comment.count({ where: { id: leoComment.id } })).toBe(0);
  });

  it('forbids other members (403) but lets owners and admins moderate', async () => {
    const { admin, maya, priya, leo, task, otherTask, leoComment, priyaComment } = await seedWorld();
    expect((await api(priya).delete(`${commentsUrl(task.id)}/${leoComment.id}`)).status).toBe(403);
    expect((await api(leo).delete(`${commentsUrl(otherTask.id)}/${priyaComment.id}`)).status).toBe(403);

    expect((await api(maya).delete(`${commentsUrl(task.id)}/${leoComment.id}`)).status).toBe(204);
    expect((await api(admin).delete(`${commentsUrl(otherTask.id)}/${priyaComment.id}`)).status).toBe(204);
  });

  it('answers 404 for comments on another task or outsiders, and 409 when archived', async () => {
    const { maya, zara, leo, project, task, leoComment, priyaComment } = await seedWorld();
    expect((await api(maya).delete(`${commentsUrl(task.id)}/${priyaComment.id}`)).status).toBe(404);
    expect((await api(zara).delete(`${commentsUrl(task.id)}/${leoComment.id}`)).status).toBe(404);

    await archive(project.id);
    expect((await api(leo).delete(`${commentsUrl(task.id)}/${leoComment.id}`)).status).toBe(409);
    expect(await prisma.comment.count()).toBe(2);
  });
});
