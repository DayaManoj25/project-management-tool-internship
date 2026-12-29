import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import type { Prisma, Role } from '../src/generated/prisma/client';
import { authHeader, createUser, resetDatabase } from './helpers';

// INTEGRATION tests for tasks: the board list, create (incl. subtasks),
// detail, update, delete (reporter rule) and the rules about assignees,
// parents, labels and archived projects.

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

// "Website" (Engineering workspace): Maya OWNER, Leo + Priya MEMBER.
// "Campaign" (Marketing workspace): Omar OWNER only.
// Zara is in nothing; Ava is an admin.
async function seedWorld() {
  const admin = await createUser({ name: 'Ava Admin', email: 'admin@teamflow.example', role: 'ADMIN' });
  const maya = await createUser({ name: 'Maya Manager', email: 'maya@teamflow.example', role: 'MANAGER' });
  const omar = await createUser({ name: 'Omar Manager', email: 'omar@teamflow.example', role: 'MANAGER' });
  const leo = await createUser({ name: 'Leo Member', email: 'leo@teamflow.example' });
  const priya = await createUser({ name: 'Priya Member', email: 'priya@teamflow.example' });
  const zara = await createUser({ name: 'Zara Member', email: 'zara@teamflow.example' });

  const engineering = await prisma.workspace.create({
    data: {
      name: 'Engineering',
      ownerId: maya.id,
      labels: {
        create: [
          { name: 'feature', color: '#0e8a16' },
          { name: 'bug', color: '#d73a4a' },
        ],
      },
    },
    include: { labels: { orderBy: { name: 'asc' } } },
  });
  const marketing = await prisma.workspace.create({
    data: { name: 'Marketing', ownerId: omar.id, labels: { create: [{ name: 'campaign', color: '#c5def5' }] } },
    include: { labels: true },
  });
  const website = await prisma.project.create({
    data: {
      name: 'Website',
      workspaceId: engineering.id,
      members: {
        create: [
          { userId: maya.id, projectRole: 'OWNER' },
          { userId: leo.id, projectRole: 'MEMBER' },
          { userId: priya.id, projectRole: 'MEMBER' },
        ],
      },
    },
  });
  const campaign = await prisma.project.create({
    data: { name: 'Campaign', workspaceId: marketing.id, members: { create: [{ userId: omar.id, projectRole: 'OWNER' }] } },
  });
  const [bug, feature] = engineering.labels; // sorted by name
  return { admin, maya, omar, leo, priya, zara, website, campaign, bug: bug, feature: feature, campaignLabel: marketing.labels[0] };
}

// Insert a task directly (fast, and independent of the API under test)
function makeTask(data: Partial<Prisma.TaskUncheckedCreateInput> & { projectId: number; reporterId: number }) {
  return prisma.task.create({ data: { title: 'A task', position: 1000, ...data } });
}

const tasksUrl = (projectId: number) => `/api/v1/projects/${projectId}/tasks`;
const titles = (body: { tasks: { title: string }[] }) => body.tasks.map((t) => t.title);

describe('GET /api/v1/projects/:id/tasks (the board)', () => {
  it('returns 401 without a token', async () => {
    expect((await request(app).get('/api/v1/projects/1/tasks')).status).toBe(401);
  });

  it('lists top-level tasks by column then position, with labels, assignee and counts', async () => {
    const { maya, leo, website, bug } = await seedWorld();
    const p = { projectId: website.id, reporterId: maya.id };
    await makeTask({ ...p, title: 'Done thing', status: 'DONE', position: 1000 });
    const second = await makeTask({ ...p, title: 'Second todo', position: 2000, assigneeId: leo.id });
    await makeTask({ ...p, title: 'First todo', position: 1000, labels: { create: [{ labelId: bug.id }] } });
    await makeTask({ ...p, title: 'Subtask (hidden from board)', parentTaskId: second.id });
    await prisma.comment.create({ data: { taskId: second.id, userId: leo.id, body: 'hi' } });

    const res = await api(leo).get(tasksUrl(website.id));
    expect(res.status).toBe(200);
    expect(titles(res.body)).toEqual(['First todo', 'Second todo', 'Done thing']);
    expect(res.body.tasks[0].labels).toEqual([{ id: bug.id, name: 'bug', color: '#d73a4a' }]); // flattened
    expect(res.body.tasks[1]).toMatchObject({
      assignee: { id: leo.id, name: 'Leo Member', avatarUrl: null },
      _count: { subtasks: 1, comments: 1 },
    });
  });

  it('filters by status, priority, assignee, label and search', async () => {
    const { maya, leo, website, bug } = await seedWorld();
    const p = { projectId: website.id, reporterId: maya.id };
    await makeTask({ ...p, title: 'Fix login bug', priority: 'URGENT', labels: { create: [{ labelId: bug.id }] } });
    await makeTask({ ...p, title: 'Write docs', status: 'IN_PROGRESS', assigneeId: leo.id });

    const q = async (query: string) => titles((await api(leo).get(`${tasksUrl(website.id)}?${query}`)).body);
    expect(await q('status=IN_PROGRESS')).toEqual(['Write docs']);
    expect(await q('priority=URGENT')).toEqual(['Fix login bug']);
    expect(await q(`assigneeId=${leo.id}`)).toEqual(['Write docs']);
    expect(await q(`labelId=${bug.id}`)).toEqual(['Fix login bug']);
    expect(await q('search=LOGIN')).toEqual(['Fix login bug']);
  });

  it('hides the board from non-members (404) and rejects bad filters (400)', async () => {
    const { leo, zara, website } = await seedWorld();
    expect((await api(zara).get(tasksUrl(website.id))).status).toBe(404);
    expect((await api(leo).get(`${tasksUrl(website.id)}?status=DOING`)).status).toBe(400);
  });
});

describe('POST /api/v1/projects/:id/tasks', () => {
  it('creates a task with defaults; the creator is the reporter; cards stack at the bottom of their column', async () => {
    const { leo, website } = await seedWorld();
    const first = await api(leo).post(tasksUrl(website.id), { title: ' Set up CI ', description: '' });
    expect(first.status).toBe(201);
    expect(first.body.task).toMatchObject({
      title: 'Set up CI',
      description: null,
      status: 'TODO',
      priority: 'MEDIUM',
      position: 1000,
      reporter: { id: leo.id },
      assignee: null,
      labels: [],
      subtasks: [],
    });

    const second = await api(leo).post(tasksUrl(website.id), { title: 'Second' });
    expect(second.body.task.position).toBe(2000);
    const otherColumn = await api(leo).post(tasksUrl(website.id), { title: 'Elsewhere', status: 'DONE' });
    expect(otherColumn.body.task.position).toBe(1000); // each column has its own order
  });

  it('accepts assignee, due date and labels (duplicates ignored)', async () => {
    const { leo, priya, website, bug, feature } = await seedWorld();
    const res = await api(leo).post(tasksUrl(website.id), {
      title: 'Ship it',
      priority: 'HIGH',
      assigneeId: priya.id,
      dueDate: '2027-01-31',
      labelIds: [bug.id, feature.id, bug.id],
    });
    expect(res.status).toBe(201);
    expect(res.body.task).toMatchObject({ priority: 'HIGH', assignee: { id: priya.id }, dueDate: '2027-01-31T00:00:00.000Z' });
    expect(res.body.task.labels.map((l: { name: string }) => l.name).sort()).toEqual(['bug', 'feature']);
  });

  it('creates subtasks one level deep, only inside the same project', async () => {
    const { leo, omar, maya, website, campaign } = await seedWorld();
    const parent = await makeTask({ projectId: website.id, reporterId: maya.id, title: 'Parent' });

    const sub = await api(leo).post(tasksUrl(website.id), { title: 'Child', parentTaskId: parent.id });
    expect(sub.status).toBe(201);
    expect(sub.body.task.parent).toEqual({ id: parent.id, title: 'Parent' });

    const parentView = await api(leo).get(`/api/v1/tasks/${parent.id}`);
    expect(parentView.body.task.subtasks.map((s: { title: string }) => s.title)).toEqual(['Child']);

    const grandchild = await api(leo).post(tasksUrl(website.id), { title: 'Too deep', parentTaskId: sub.body.task.id });
    expect(grandchild.status).toBe(400);
    expect(grandchild.body.error.code).toBe('INVALID_PARENT');

    const foreign = await makeTask({ projectId: campaign.id, reporterId: omar.id });
    const crossProject = await api(leo).post(tasksUrl(website.id), { title: 'Sneaky', parentTaskId: foreign.id });
    expect(crossProject.status).toBe(400);
    expect(crossProject.body.error.code).toBe('INVALID_PARENT');
  });

  it('only allows project members as assignees and workspace labels', async () => {
    const { leo, zara, website, campaignLabel } = await seedWorld();
    const outsider = await api(leo).post(tasksUrl(website.id), { title: 'X', assigneeId: zara.id });
    expect(outsider.status).toBe(400);
    expect(outsider.body.error.code).toBe('INVALID_ASSIGNEE');

    for (const labelIds of [[campaignLabel.id], [999999]]) {
      const res = await api(leo).post(tasksUrl(website.id), { title: 'X', labelIds });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('INVALID_LABEL');
    }
    expect(await prisma.task.count()).toBe(0);
  });

  it('refuses outsiders (404) and archived projects (409), and validates input (400)', async () => {
    const { leo, zara, website } = await seedWorld();
    expect((await api(zara).post(tasksUrl(website.id), { title: 'X' })).status).toBe(404);

    for (const body of [{}, { title: '' }, { title: 'X', dueDate: '31-01-2027' }, { title: 'X', priority: 'MEGA' }]) {
      expect((await api(leo).post(tasksUrl(website.id), body)).status).toBe(400);
    }

    await prisma.project.update({ where: { id: website.id }, data: { status: 'ARCHIVED' } });
    const archived = await api(leo).post(tasksUrl(website.id), { title: 'X' });
    expect(archived.status).toBe(409);
    expect(archived.body.error.code).toBe('PROJECT_ARCHIVED');
  });
});

describe('GET /api/v1/tasks/:id', () => {
  it('returns the full task to project members', async () => {
    const { maya, leo, website } = await seedWorld();
    const task = await makeTask({ projectId: website.id, reporterId: maya.id, title: 'Detail', description: 'Long text' });
    const res = await api(leo).get(`/api/v1/tasks/${task.id}`);
    expect(res.status).toBe(200);
    expect(res.body.task).toMatchObject({
      id: task.id,
      projectId: website.id,
      description: 'Long text',
      reporter: { id: maya.id, name: 'Maya Manager', avatarUrl: null },
      parent: null,
    });
    expect(res.body.task.reporter).not.toHaveProperty('email'); // summary fields only
  });

  it('answers 404 to non-members, exactly like for a task that does not exist', async () => {
    const { maya, zara, website } = await seedWorld();
    const task = await makeTask({ projectId: website.id, reporterId: maya.id });
    const hidden = await api(zara).get(`/api/v1/tasks/${task.id}`);
    const missing = await api(zara).get('/api/v1/tasks/999999');
    expect(hidden.status).toBe(404);
    expect(hidden.body).toEqual(missing.body);
  });
});

describe('PATCH /api/v1/tasks/:id', () => {
  it('edits fields; null clears assignee, description and due date; labelIds replaces the set', async () => {
    const { maya, leo, priya, website, bug, feature } = await seedWorld();
    const task = await makeTask({
      projectId: website.id,
      reporterId: maya.id,
      description: 'old',
      assigneeId: priya.id,
      dueDate: new Date('2027-02-01'),
      labels: { create: [{ labelId: bug.id }] },
    });
    const url = `/api/v1/tasks/${task.id}`;

    const res = await api(leo).patch(url, { title: 'Renamed', priority: 'LOW', labelIds: [feature.id] });
    expect(res.status).toBe(200);
    expect(res.body.task).toMatchObject({ title: 'Renamed', priority: 'LOW', labels: [{ name: 'feature' }] });

    const cleared = await api(leo).patch(url, { assigneeId: null, description: null, dueDate: null, labelIds: [] });
    expect(cleared.body.task).toMatchObject({ assignee: null, description: null, dueDate: null, labels: [] });
  });

  it('moves a task to the bottom of its new column when the status changes', async () => {
    const { maya, leo, website } = await seedWorld();
    const p = { projectId: website.id, reporterId: maya.id };
    await makeTask({ ...p, status: 'DONE', position: 5000 });
    const task = await makeTask({ ...p, status: 'TODO', position: 1000 });

    const moved = await api(leo).patch(`/api/v1/tasks/${task.id}`, { status: 'DONE' });
    expect(moved.body.task).toMatchObject({ status: 'DONE', position: 6000 });

    const sameColumn = await api(leo).patch(`/api/v1/tasks/${task.id}`, { status: 'DONE', title: 'Still last' });
    expect(sameColumn.body.task.position).toBe(6000); // unchanged
  });

  it('enforces membership (404), assignee rule (400), archived (409) and a non-empty body (400)', async () => {
    const { maya, leo, zara, website } = await seedWorld();
    const task = await makeTask({ projectId: website.id, reporterId: maya.id });
    const url = `/api/v1/tasks/${task.id}`;

    expect((await api(zara).patch(url, { title: 'X' })).status).toBe(404);
    expect((await api(leo).patch(url, { assigneeId: zara.id })).body.error.code).toBe('INVALID_ASSIGNEE');
    expect((await api(leo).patch(url, {})).status).toBe(400);

    await prisma.project.update({ where: { id: website.id }, data: { status: 'ARCHIVED' } });
    expect((await api(leo).patch(url, { title: 'X' })).status).toBe(409);
  });
});

describe('DELETE /api/v1/tasks/:id', () => {
  it('lets the reporter delete their own task, with its subtasks and comments', async () => {
    const { leo, website } = await seedWorld();
    const task = await makeTask({ projectId: website.id, reporterId: leo.id });
    await makeTask({ projectId: website.id, reporterId: leo.id, parentTaskId: task.id });
    await prisma.comment.create({ data: { taskId: task.id, userId: leo.id, body: 'note' } });

    expect((await api(leo).delete(`/api/v1/tasks/${task.id}`)).status).toBe(204);
    expect(await prisma.task.count()).toBe(0); // subtask gone too (cascade)
    expect(await prisma.comment.count()).toBe(0);
  });

  it("forbids members from deleting other people's tasks; owners and admins may", async () => {
    const { admin, maya, leo, priya, website } = await seedWorld();
    const a = await makeTask({ projectId: website.id, reporterId: priya.id });
    const b = await makeTask({ projectId: website.id, reporterId: priya.id });

    const denied = await api(leo).delete(`/api/v1/tasks/${a.id}`);
    expect(denied.status).toBe(403);
    expect(denied.body.error.message).toMatch(/creator/);

    expect((await api(maya).delete(`/api/v1/tasks/${a.id}`)).status).toBe(204);
    expect((await api(admin).delete(`/api/v1/tasks/${b.id}`)).status).toBe(204);
  });

  it('refuses outsiders (404), reporters who left the project (404) and archived projects (409)', async () => {
    const { maya, leo, zara, website } = await seedWorld();
    const zaraOld = await makeTask({ projectId: website.id, reporterId: zara.id }); // Zara created it, then left
    expect((await api(zara).delete(`/api/v1/tasks/${zaraOld.id}`)).status).toBe(404);

    const leos = await makeTask({ projectId: website.id, reporterId: leo.id });
    await prisma.project.update({ where: { id: website.id }, data: { status: 'ARCHIVED' } });
    expect((await api(leo).delete(`/api/v1/tasks/${leos.id}`)).status).toBe(409);
    expect((await api(maya).delete(`/api/v1/tasks/${leos.id}`)).status).toBe(409);
    expect(await prisma.task.count()).toBe(2);
  });
});

describe('GET /api/v1/projects/:id/labels', () => {
  it("lists the labels of the project's workspace only", async () => {
    const { leo, zara, website } = await seedWorld();
    const res = await api(leo).get(`/api/v1/projects/${website.id}/labels`);
    expect(res.status).toBe(200);
    expect(res.body.labels.map((l: { name: string }) => l.name)).toEqual(['bug', 'feature']); // no "campaign"
    expect((await api(zara).get(`/api/v1/projects/${website.id}/labels`)).status).toBe(404);
  });
});
