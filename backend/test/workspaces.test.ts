import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import { authHeader, createUser, resetDatabase } from './helpers';

// INTEGRATION tests for /api/v1/workspaces: who can see (else 404), who can
// create (global role, else 403) and who can rename (owner/admin, else 403).

const app = createApp();

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

// Maya owns "Engineering"; Leo is a member of a project inside it;
// Zara has nothing to do with it; Omar owns "Marketing".
async function seedWorld() {
  const admin = await createUser({ name: 'Ava Admin', email: 'admin@teamflow.example', role: 'ADMIN' });
  const maya = await createUser({ name: 'Maya Manager', email: 'maya@teamflow.example', role: 'MANAGER' });
  const omar = await createUser({ name: 'Omar Manager', email: 'omar@teamflow.example', role: 'MANAGER' });
  const leo = await createUser({ name: 'Leo Member', email: 'leo@teamflow.example' });
  const zara = await createUser({ name: 'Zara Member', email: 'zara@teamflow.example' });

  const engineering = await prisma.workspace.create({ data: { name: 'Engineering', ownerId: maya.id } });
  const marketing = await prisma.workspace.create({ data: { name: 'Marketing', ownerId: omar.id } });
  await prisma.project.create({
    data: {
      name: 'Website',
      workspaceId: engineering.id,
      members: { create: [{ userId: maya.id, projectRole: 'OWNER' }, { userId: leo.id, projectRole: 'MEMBER' }] },
    },
  });
  return { admin, maya, omar, leo, zara, engineering, marketing };
}

const names = (body: { workspaces: { name: string }[] }) => body.workspaces.map((w) => w.name);

describe('GET /api/v1/workspaces', () => {
  it('returns 401 without a token', async () => {
    expect((await request(app).get('/api/v1/workspaces')).status).toBe(401);
  });

  it('shows each user only the workspaces they own or have a project in; admins see all', async () => {
    const { admin, maya, leo, zara } = await seedWorld();
    const as = (u: { id: number; role: 'ADMIN' | 'MANAGER' | 'MEMBER' }) =>
      request(app).get('/api/v1/workspaces').set('Authorization', authHeader(u));

    expect(names((await as(admin)).body)).toEqual(['Engineering', 'Marketing']);
    expect(names((await as(maya)).body)).toEqual(['Engineering']); // owner
    expect(names((await as(leo)).body)).toEqual(['Engineering']); // member of a project inside
    expect(names((await as(zara)).body)).toEqual([]); // nothing
  });

  it('returns the owner as id + name only (no private user fields)', async () => {
    const { maya } = await seedWorld();
    const res = await request(app).get('/api/v1/workspaces').set('Authorization', authHeader(maya));
    expect(res.body.workspaces[0]).toEqual({
      id: expect.any(Number),
      name: 'Engineering',
      createdAt: expect.any(String),
      owner: { id: maya.id, name: 'Maya Manager' },
    });
  });
});

describe('GET /api/v1/workspaces/:id', () => {
  it('returns the workspace to someone who can see it', async () => {
    const { leo, engineering } = await seedWorld();
    const res = await request(app).get(`/api/v1/workspaces/${engineering.id}`).set('Authorization', authHeader(leo));
    expect(res.status).toBe(200);
    expect(res.body.workspace.name).toBe('Engineering');
  });

  it('answers 404 to outsiders, exactly like for a workspace that does not exist', async () => {
    const { zara, engineering } = await seedWorld();
    const hidden = await request(app).get(`/api/v1/workspaces/${engineering.id}`).set('Authorization', authHeader(zara));
    const missing = await request(app).get('/api/v1/workspaces/999999').set('Authorization', authHeader(zara));
    expect(hidden.status).toBe(404);
    expect(hidden.body).toEqual(missing.body); // nothing tells them apart
  });

  it('rejects a non-numeric id with 400', async () => {
    const { maya } = await seedWorld();
    const res = await request(app).get('/api/v1/workspaces/abc').set('Authorization', authHeader(maya));
    expect(res.status).toBe(400);
  });
});

describe('POST /api/v1/workspaces', () => {
  it('lets a manager create a workspace that they own', async () => {
    const { maya } = await seedWorld();
    const res = await request(app)
      .post('/api/v1/workspaces')
      .set('Authorization', authHeader(maya))
      .send({ name: '  Design  ' });

    expect(res.status).toBe(201);
    expect(res.body.workspace).toMatchObject({ name: 'Design', owner: { id: maya.id } }); // trimmed
  });

  it('forbids members from creating workspaces (403)', async () => {
    const { leo } = await seedWorld();
    const res = await request(app).post('/api/v1/workspaces').set('Authorization', authHeader(leo)).send({ name: 'X' });
    expect(res.status).toBe(403);
  });

  it('validates the name (400)', async () => {
    const { maya } = await seedWorld();
    for (const body of [{}, { name: '   ' }, { name: 'x'.repeat(101) }]) {
      const res = await request(app).post('/api/v1/workspaces').set('Authorization', authHeader(maya)).send(body);
      expect(res.status).toBe(400);
    }
  });
});

describe('PATCH /api/v1/workspaces/:id', () => {
  it('lets the owner and admins rename it', async () => {
    const { admin, maya, engineering } = await seedWorld();
    for (const [user, name] of [
      [maya, 'Eng'],
      [admin, 'Engineering Dept'],
    ] as const) {
      const res = await request(app)
        .patch(`/api/v1/workspaces/${engineering.id}`)
        .set('Authorization', authHeader(user))
        .send({ name });
      expect(res.status).toBe(200);
      expect(res.body.workspace.name).toBe(name);
    }
  });

  it('forbids project members (403) and hides it from outsiders and other owners (404)', async () => {
    const { leo, zara, omar, engineering } = await seedWorld();
    const rename = (u: typeof leo) =>
      request(app).patch(`/api/v1/workspaces/${engineering.id}`).set('Authorization', authHeader(u)).send({ name: 'X' });

    expect((await rename(leo)).status).toBe(403);
    expect((await rename(zara)).status).toBe(404);
    expect((await rename(omar)).status).toBe(404); // a manager, but not of THIS workspace
    expect((await prisma.workspace.findUnique({ where: { id: engineering.id } }))?.name).toBe('Engineering');
  });
});
