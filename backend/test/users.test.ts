import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import { publicUserFields } from '../src/modules/users/user.fields';
import { authHeader, createUser, resetDatabase } from './helpers';

// INTEGRATION tests for /api/v1/users: authentication (401), role-based
// authorization (403), validation (400) and the role-change business rules.

const app = createApp();

// Exactly the safe fields: catches a leaked passwordHash (or any other extra field)
const SAFE_KEYS = Object.keys(publicUserFields).sort();
const keysOf = (user: object) => Object.keys(user).sort();

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

async function seedUsers() {
  const admin = await createUser({ name: 'Ava Admin', email: 'admin@teamflow.example', role: 'ADMIN' });
  const manager = await createUser({ name: 'Maya Manager', email: 'maya@teamflow.example', role: 'MANAGER' });
  const member = await createUser({ name: 'Leo Member', email: 'leo@teamflow.example', role: 'MEMBER' });
  return { admin, manager, member };
}

describe('GET /api/v1/users', () => {
  it('returns 401 without a token', async () => {
    const res = await request(app).get('/api/v1/users');
    expect(res.status).toBe(401);
  });

  it('lets any logged-in user list colleagues, sorted by name, without password hashes', async () => {
    const { member } = await seedUsers();
    const res = await request(app).get('/api/v1/users').set('Authorization', authHeader(member));

    expect(res.status).toBe(200);
    expect(res.body.total).toBe(3);
    expect(res.body.users.map((u: { name: string }) => u.name)).toEqual(['Ava Admin', 'Leo Member', 'Maya Manager']);
    for (const user of res.body.users) expect(keysOf(user)).toEqual(SAFE_KEYS);
  });

  it('filters by search text (case-insensitive) and by role', async () => {
    const { member } = await seedUsers();
    const bySearch = await request(app).get('/api/v1/users?search=MAYA').set('Authorization', authHeader(member));
    expect(bySearch.body.users.map((u: { email: string }) => u.email)).toEqual(['maya@teamflow.example']);

    const byRole = await request(app).get('/api/v1/users?role=ADMIN').set('Authorization', authHeader(member));
    expect(byRole.body.users.map((u: { role: string }) => u.role)).toEqual(['ADMIN']);
  });

  it('can list only the people who are in no team yet', async () => {
    const { admin, manager, member } = await seedUsers();
    await prisma.team.create({
      data: { name: 'Platform', leadId: manager.id, members: { create: { userId: manager.id, designation: 'Team Lead' } } },
    });
    const free = await request(app).get('/api/v1/users?team=none').set('Authorization', authHeader(member));
    expect(free.body.users.map((u: { id: number }) => u.id)).toEqual([admin.id, member.id]);
    expect(free.body.total).toBe(2);

    // together with a search
    const found = await request(app).get('/api/v1/users?team=none&search=ma').set('Authorization', authHeader(member));
    expect(found.body.users).toEqual([]);
    const invalid = await request(app).get('/api/v1/users?team=1').set('Authorization', authHeader(member));
    expect(invalid.status).toBe(400);
  });

  it('paginates with page and pageSize', async () => {
    const { member } = await seedUsers();
    const res = await request(app).get('/api/v1/users?page=2&pageSize=2').set('Authorization', authHeader(member));
    expect(res.body).toMatchObject({ page: 2, pageSize: 2, total: 3 });
    expect(res.body.users).toHaveLength(1); // 3 users, 2 per page -> page 2 has 1
  });

  it('rejects invalid query values with 400', async () => {
    const { member } = await seedUsers();
    const res = await request(app).get('/api/v1/users?pageSize=1000&role=KING').set('Authorization', authHeader(member));
    expect(res.status).toBe(400);
    expect(res.body.error.details.map((d: { field: string }) => d.field).sort()).toEqual(['pageSize', 'role']);
  });
});

describe('GET /api/v1/users/:id', () => {
  it('returns one user', async () => {
    const { member, manager } = await seedUsers();
    const res = await request(app).get(`/api/v1/users/${manager.id}`).set('Authorization', authHeader(member));
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: manager.id, name: 'Maya Manager' });
    expect(keysOf(res.body.user)).toEqual(SAFE_KEYS);
  });

  it('returns 404 for an unknown id and 400 for a non-numeric id', async () => {
    const { member } = await seedUsers();
    const missing = await request(app).get('/api/v1/users/999999').set('Authorization', authHeader(member));
    expect(missing.status).toBe(404);
    const invalid = await request(app).get('/api/v1/users/abc').set('Authorization', authHeader(member));
    expect(invalid.status).toBe(400);
    // Bigger than a Postgres INTEGER: must be a clean 400, not a database crash (500)
    const huge = await request(app).get('/api/v1/users/3000000000').set('Authorization', authHeader(member));
    expect(huge.status).toBe(400);
  });
});

describe('PATCH /api/v1/users/:id/role', () => {
  it('lets an ADMIN promote a member to manager', async () => {
    const { admin, member } = await seedUsers();
    const res = await request(app)
      .patch(`/api/v1/users/${member.id}/role`)
      .set('Authorization', authHeader(admin))
      .send({ role: 'MANAGER' });

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ id: member.id, role: 'MANAGER' });
    expect(keysOf(res.body.user)).toEqual(SAFE_KEYS);
    expect((await prisma.user.findUnique({ where: { id: member.id } }))?.role).toBe('MANAGER');
  });

  it.each(['MEMBER', 'MANAGER'] as const)('returns 403 for a %s (only admins change roles)', async (role) => {
    const { admin, manager, member } = await seedUsers();
    const actor = role === 'MEMBER' ? member : manager;
    const res = await request(app).patch(`/api/v1/users/${admin.id}/role`).set('Authorization', authHeader(actor)).send({ role: 'MEMBER' });

    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('checks the role BEFORE anything else (a member gets 403 even with an invalid body)', async () => {
    // If requireRole('ADMIN') were missing from the route, validation would run
    // and answer 400. 403 proves the guard runs first.
    const { member, admin } = await seedUsers();
    const res = await request(app)
      .patch(`/api/v1/users/${admin.id}/role`)
      .set('Authorization', authHeader(member))
      .send({ role: 'SUPERUSER' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('does not let a member promote THEMSELVES (privilege escalation)', async () => {
    const { member } = await seedUsers();
    const res = await request(app)
      .patch(`/api/v1/users/${member.id}/role`)
      .set('Authorization', authHeader(member))
      .send({ role: 'ADMIN' });
    expect(res.status).toBe(403);
    expect((await prisma.user.findUnique({ where: { id: member.id } }))?.role).toBe('MEMBER');
  });

  it('does not let an admin change their own role (no accidental lock-out)', async () => {
    const { admin } = await seedUsers();
    const res = await request(app).patch(`/api/v1/users/${admin.id}/role`).set('Authorization', authHeader(admin)).send({ role: 'MEMBER' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CANNOT_CHANGE_OWN_ROLE');
  });

  it('validates the role and the user id', async () => {
    const { admin, member } = await seedUsers();
    const badRole = await request(app)
      .patch(`/api/v1/users/${member.id}/role`)
      .set('Authorization', authHeader(admin))
      .send({ role: 'SUPERUSER' });
    expect(badRole.status).toBe(400);

    const unknownUser = await request(app)
      .patch('/api/v1/users/999999/role')
      .set('Authorization', authHeader(admin))
      .send({ role: 'MANAGER' });
    expect(unknownUser.status).toBe(404);
  });

  it('applies a demotion IMMEDIATELY, even though the old token still says ADMIN', async () => {
    const { admin, member } = await seedUsers();
    const secondAdmin = await createUser({ email: 'admin2@teamflow.example', role: 'ADMIN' });
    const oldToken = authHeader(secondAdmin); // signed while they were ADMIN

    await request(app)
      .patch(`/api/v1/users/${secondAdmin.id}/role`)
      .set('Authorization', authHeader(admin))
      .send({ role: 'MEMBER' })
      .expect(200);

    // Same (still unexpired) token, but the role is read fresh from the DB
    const res = await request(app).patch(`/api/v1/users/${member.id}/role`).set('Authorization', oldToken).send({ role: 'ADMIN' });
    expect(res.status).toBe(403);
  });

  it('never ends with zero admins when two admins demote each other at the same time', async () => {
    const adminA = await createUser({ email: 'a@teamflow.example', role: 'ADMIN' });
    const adminB = await createUser({ email: 'b@teamflow.example', role: 'ADMIN' });

    // Fire both requests concurrently. Serializable isolation lets at most one win.
    const results = await Promise.all([
      request(app).patch(`/api/v1/users/${adminB.id}/role`).set('Authorization', authHeader(adminA)).send({ role: 'MEMBER' }),
      request(app).patch(`/api/v1/users/${adminA.id}/role`).set('Authorization', authHeader(adminB)).send({ role: 'MEMBER' }),
    ]);

    // One wins; the other is refused (403: no longer an admin), never a 500
    // (a, b) => a - b: the default sort compares numbers as TEXT ([1000, 200] stays as is)
    expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([200, 403]);
    expect(await prisma.user.count({ where: { role: 'ADMIN' } })).toBe(1);
  });
});
