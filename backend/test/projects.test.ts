import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import type { Role } from '../src/generated/prisma/client';
import { memberUserFields } from '../src/modules/projects/project.fields';
import { authHeader, createUser, resetDatabase } from './helpers';

// INTEGRATION tests for /api/v1/projects and /api/v1/projects/:id/members:
// visibility (404), project roles (403), validation (400), the archived =
// read-only rule and the "at least one owner" rule (409).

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

// Maya (manager) owns workspace "Engineering" and the projects in it.
// "Website": Maya OWNER + Leo MEMBER.   "Secret": Maya only.
// Zara is a member who belongs to nothing. Ava is an admin.
async function seedWorld() {
  const admin = await createUser({ name: 'Ava Admin', email: 'admin@teamflow.example', role: 'ADMIN' });
  const maya = await createUser({ name: 'Maya Manager', email: 'maya@teamflow.example', role: 'MANAGER' });
  const leo = await createUser({ name: 'Leo Member', email: 'leo@teamflow.example' });
  const zara = await createUser({ name: 'Zara Member', email: 'zara@teamflow.example' });

  const workspace = await prisma.workspace.create({ data: { name: 'Engineering', ownerId: maya.id } });
  const website = await prisma.project.create({
    data: {
      name: 'Website',
      workspaceId: workspace.id,
      members: {
        create: [
          { userId: leo.id, projectRole: 'MEMBER' },
          { userId: maya.id, projectRole: 'OWNER' },
        ],
      },
    },
  });
  const secret = await prisma.project.create({
    data: { name: 'Secret', workspaceId: workspace.id, members: { create: [{ userId: maya.id, projectRole: 'OWNER' }] } },
  });
  return { admin, maya, leo, zara, workspace, website, secret };
}

const projectNames = (body: { projects: { name: string }[] }) => body.projects.map((p) => p.name);

describe('GET /api/v1/projects', () => {
  it('returns 401 without a token', async () => {
    expect((await request(app).get('/api/v1/projects')).status).toBe(401);
  });

  it('lists only the projects the user is a member of, with their role and counts', async () => {
    const { leo } = await seedWorld();
    const res = await api(leo).get('/api/v1/projects');

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1);
    expect(res.body.projects).toEqual([
      expect.objectContaining({
        name: 'Website',
        status: 'ACTIVE',
        myRole: 'MEMBER',
        workspace: { id: expect.any(Number), name: 'Engineering' },
        _count: { members: 2, tasks: 0 },
      }),
    ]);
    expect(res.body.projects[0]).not.toHaveProperty('members'); // internal helper field removed
  });

  it('shows admins every project (myRole null when not a member) and outsiders none', async () => {
    const { admin, zara } = await seedWorld();
    const asAdmin = await api(admin).get('/api/v1/projects');
    expect(projectNames(asAdmin.body)).toEqual(['Secret', 'Website']);
    expect(asAdmin.body.projects.every((p: { myRole: unknown }) => p.myRole === null)).toBe(true);

    const asZara = await api(zara).get('/api/v1/projects');
    expect(asZara.body).toMatchObject({ projects: [], total: 0 });
  });

  it('filters by status, workspace and search, and paginates', async () => {
    const { maya, workspace, secret } = await seedWorld();
    await prisma.project.update({ where: { id: secret.id }, data: { status: 'ARCHIVED' } });

    expect(projectNames((await api(maya).get('/api/v1/projects?status=ARCHIVED')).body)).toEqual(['Secret']);
    expect(projectNames((await api(maya).get('/api/v1/projects?search=WEB')).body)).toEqual(['Website']);
    expect((await api(maya).get(`/api/v1/projects?workspaceId=${workspace.id}`)).body.total).toBe(2);
    expect((await api(maya).get('/api/v1/projects?workspaceId=999999')).body.total).toBe(0);

    const page2 = await api(maya).get('/api/v1/projects?page=2&pageSize=1');
    expect(page2.body).toMatchObject({ page: 2, pageSize: 1, total: 2 });
    expect(projectNames(page2.body)).toEqual(['Website']);
  });

  it('rejects invalid query values with 400', async () => {
    const { maya } = await seedWorld();
    for (const q of ['status=DELETED', 'pageSize=500', 'workspaceId=abc']) {
      expect((await api(maya).get(`/api/v1/projects?${q}`)).status).toBe(400);
    }
  });
});

describe('GET /api/v1/projects/:id', () => {
  it('returns the project with its members, owners first, without private user fields', async () => {
    const { leo, maya, website } = await seedWorld();
    const res = await api(leo).get(`/api/v1/projects/${website.id}`);

    expect(res.status).toBe(200);
    expect(res.body.project).toMatchObject({ name: 'Website', myRole: 'MEMBER', _count: { tasks: 0 } });
    expect(res.body.project.members.map((m: { userId: number; projectRole: string }) => [m.userId, m.projectRole])).toEqual([
      [maya.id, 'OWNER'],
      [leo.id, 'MEMBER'],
    ]);
    for (const m of res.body.project.members) {
      expect(Object.keys(m.user).sort()).toEqual(Object.keys(memberUserFields).sort()); // no passwordHash, no role
    }
  });

  it('answers 404 to non-members, exactly like for a project that does not exist', async () => {
    const { leo, zara, website, secret } = await seedWorld();
    const notMine = await api(leo).get(`/api/v1/projects/${secret.id}`);
    const outsider = await api(zara).get(`/api/v1/projects/${website.id}`);
    const missing = await api(zara).get('/api/v1/projects/999999');

    expect([notMine.status, outsider.status, missing.status]).toEqual([404, 404, 404]);
    expect(outsider.body).toEqual(missing.body);
  });

  it('lets admins view any project', async () => {
    const { admin, secret } = await seedWorld();
    const res = await api(admin).get(`/api/v1/projects/${secret.id}`);
    expect(res.status).toBe(200);
    expect(res.body.project.myRole).toBeNull();
  });
});

describe('POST /api/v1/projects', () => {
  it('lets the workspace owner create a project and makes them its OWNER', async () => {
    const { maya, workspace } = await seedWorld();
    const res = await api(maya).post('/api/v1/projects', { workspaceId: workspace.id, name: ' Mobile App ', description: '  ' });

    expect(res.status).toBe(201);
    expect(res.body.project).toMatchObject({ name: 'Mobile App', description: null, status: 'ACTIVE', myRole: 'OWNER' });
    expect(res.body.project.members).toEqual([expect.objectContaining({ userId: maya.id, projectRole: 'OWNER' })]);
  });

  it('lets an admin create a project in any workspace (and become its owner)', async () => {
    const { admin, workspace } = await seedWorld();
    const res = await api(admin).post('/api/v1/projects', { workspaceId: workspace.id, name: 'Ops' });
    expect(res.status).toBe(201);
    expect(res.body.project.myRole).toBe('OWNER');
  });

  it('forbids project members of the workspace (403) and hides it from outsiders (404)', async () => {
    const { leo, zara, workspace } = await seedWorld();
    const body = { workspaceId: workspace.id, name: 'Nope' };
    expect((await api(leo).post('/api/v1/projects', body)).status).toBe(403);
    expect((await api(zara).post('/api/v1/projects', body)).status).toBe(404);
    expect((await api(zara).post('/api/v1/projects', { ...body, workspaceId: 999999 })).status).toBe(404);
    expect(await prisma.project.count()).toBe(2); // nothing was created
  });

  it('validates the body (400)', async () => {
    const { maya, workspace } = await seedWorld();
    for (const body of [{ name: 'No workspace' }, { workspaceId: workspace.id }, { workspaceId: workspace.id, name: '' }]) {
      expect((await api(maya).post('/api/v1/projects', body)).status).toBe(400);
    }
  });
});

describe('PATCH /api/v1/projects/:id', () => {
  it('lets owners edit; description null clears it', async () => {
    const { maya, website } = await seedWorld();
    const res = await api(maya).patch(`/api/v1/projects/${website.id}`, { name: 'Website v2', description: 'New site' });
    expect(res.status).toBe(200);
    expect(res.body.project).toMatchObject({ name: 'Website v2', description: 'New site', myRole: 'OWNER' });

    const cleared = await api(maya).patch(`/api/v1/projects/${website.id}`, { description: null });
    expect(cleared.body.project.description).toBeNull();
  });

  it('forbids members (403), hides from outsiders (404), and lets admins edit', async () => {
    const { admin, leo, zara, website } = await seedWorld();
    expect((await api(leo).patch(`/api/v1/projects/${website.id}`, { name: 'X' })).status).toBe(403);
    expect((await api(zara).patch(`/api/v1/projects/${website.id}`, { name: 'X' })).status).toBe(404);
    expect((await api(admin).patch(`/api/v1/projects/${website.id}`, { name: 'By admin' })).status).toBe(200);
  });

  it('makes an archived project read-only until it is un-archived', async () => {
    const { maya, website } = await seedWorld();
    const url = `/api/v1/projects/${website.id}`;

    expect((await api(maya).patch(url, { status: 'ARCHIVED' })).body.project.status).toBe('ARCHIVED');

    const edit = await api(maya).patch(url, { name: 'Sneaky edit' });
    expect(edit.status).toBe(409);
    expect(edit.body.error.code).toBe('PROJECT_ARCHIVED');
    // still visible (archive keeps the data)
    expect((await api(maya).get(url)).body.project.name).toBe('Website');

    // un-archiving is allowed, and may come with other edits
    const restored = await api(maya).patch(url, { status: 'ACTIVE', name: 'Website again' });
    expect(restored.status).toBe(200);
    expect(restored.body.project).toMatchObject({ status: 'ACTIVE', name: 'Website again' });
  });

  it('rejects an empty or invalid body (400)', async () => {
    const { maya, website } = await seedWorld();
    for (const body of [{}, { status: 'DELETED' }, { name: '' }]) {
      expect((await api(maya).patch(`/api/v1/projects/${website.id}`, body)).status).toBe(400);
    }
  });
});

describe('project members', () => {
  const membersUrl = (projectId: number) => `/api/v1/projects/${projectId}/members`;

  it('lets an owner add a member, who can then see the project', async () => {
    const { maya, zara, website } = await seedWorld();
    const res = await api(maya).post(membersUrl(website.id), { userId: zara.id });

    expect(res.status).toBe(201);
    expect(res.body.member).toMatchObject({ userId: zara.id, projectRole: 'MEMBER', user: { name: 'Zara Member' } });
    expect((await api(zara).get(`/api/v1/projects/${website.id}`)).status).toBe(200);
  });

  it('refuses duplicates (409), unknown users (404) and non-owners (403/404)', async () => {
    const { maya, leo, zara, website } = await seedWorld();
    const dup = await api(maya).post(membersUrl(website.id), { userId: leo.id });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('ALREADY_MEMBER');

    expect((await api(maya).post(membersUrl(website.id), { userId: 999999 })).status).toBe(404);
    expect((await api(leo).post(membersUrl(website.id), { userId: zara.id })).status).toBe(403); // member, not owner
    expect((await api(zara).post(membersUrl(website.id), { userId: zara.id })).status).toBe(404); // can't add yourself
    expect((await api(maya).post(membersUrl(website.id), { userId: zara.id, projectRole: 'BOSS' })).status).toBe(400);
  });

  it('changes project roles, but never removes the last owner (409)', async () => {
    const { maya, leo, website } = await seedWorld();
    const url = (userId: number) => `${membersUrl(website.id)}/${userId}`;

    // Maya is the only owner: she can't demote herself
    const alone = await api(maya).patch(url(maya.id), { projectRole: 'MEMBER' });
    expect(alone.status).toBe(409);
    expect(alone.body.error.code).toBe('LAST_OWNER');

    // Promote Leo first, then Maya can step down
    expect((await api(maya).patch(url(leo.id), { projectRole: 'OWNER' })).body.member.projectRole).toBe('OWNER');
    expect((await api(maya).patch(url(maya.id), { projectRole: 'MEMBER' })).status).toBe(200);
    expect((await api(leo).get(`/api/v1/projects/${website.id}`)).body.project.myRole).toBe('OWNER');
  });

  it('lets members leave, owners remove others, and protects the last owner', async () => {
    const { maya, leo, zara, website } = await seedWorld();
    const url = (userId: number) => `${membersUrl(website.id)}/${userId}`;

    expect((await api(leo).delete(url(maya.id))).status).toBe(403); // members can't remove others
    const lastOwner = await api(maya).delete(url(maya.id));
    expect(lastOwner.status).toBe(409);
    expect(lastOwner.body.error.code).toBe('LAST_OWNER');

    expect((await api(leo).delete(url(leo.id))).status).toBe(204); // leaving
    expect((await api(leo).get(`/api/v1/projects/${website.id}`)).status).toBe(404); // gone for him now

    expect((await api(maya).delete(url(zara.id))).status).toBe(404); // not a member
  });

  it("unassigns a removed member's tasks in that project only", async () => {
    const { maya, leo, website, secret } = await seedWorld();
    await prisma.projectMember.create({ data: { projectId: secret.id, userId: leo.id } });
    const inWebsite = await prisma.task.create({
      data: { projectId: website.id, reporterId: maya.id, assigneeId: leo.id, title: 'W', position: 1000 },
    });
    const inSecret = await prisma.task.create({
      data: { projectId: secret.id, reporterId: maya.id, assigneeId: leo.id, title: 'S', position: 1000 },
    });

    expect((await api(maya).delete(`${membersUrl(website.id)}/${leo.id}`)).status).toBe(204);
    expect((await prisma.task.findUnique({ where: { id: inWebsite.id } }))?.assigneeId).toBeNull();
    expect((await prisma.task.findUnique({ where: { id: inSecret.id } }))?.assigneeId).toBe(leo.id); // untouched
  });

  it('blocks member changes in an archived project (409)', async () => {
    const { maya, leo, zara, website } = await seedWorld();
    await prisma.project.update({ where: { id: website.id }, data: { status: 'ARCHIVED' } });

    const results = await Promise.all([
      api(maya).post(membersUrl(website.id), { userId: zara.id }),
      api(maya).patch(`${membersUrl(website.id)}/${leo.id}`, { projectRole: 'OWNER' }),
      api(leo).delete(`${membersUrl(website.id)}/${leo.id}`),
    ]);
    for (const res of results) {
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('PROJECT_ARCHIVED');
    }
  });
});
