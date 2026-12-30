import request from 'supertest';
import { createApp } from '../src/app';
import { env } from '../src/config/env';
import { prisma } from '../src/db/prisma';
import { createUser, getRefreshCookie, resetDatabase, TEST_PASSWORD } from './helpers';

// INTEGRATION tests: real HTTP requests (via Supertest) through the whole
// stack: routes -> validation -> controller -> service -> real Postgres.

const app = createApp({ authRateLimitMax: 1000 }); // don't let the limiter interfere here

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

describe('POST /api/v1/auth/register', () => {
  it('creates a MEMBER account, returns an access token and sets an httpOnly refresh cookie', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'New Person', email: 'New.Person@TeamFlow.example', password: 'GoodPassword1' });

    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ name: 'New Person', email: 'new.person@teamflow.example', role: 'MEMBER' });
    expect(res.body.user.passwordHash).toBeUndefined(); // never leaked
    expect(typeof res.body.accessToken).toBe('string');

    const cookie = (res.headers['set-cookie'] as unknown as string[]).find((c) => c.startsWith('refresh_token='));
    expect(cookie).toMatch(/HttpOnly/);
    expect(cookie).toMatch(/SameSite=Strict/);
    expect(cookie).toMatch(/Path=\/api\/v1\/auth/);
  });

  it('ignores a "role" field sent by the client (no self-promotion to ADMIN)', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'Sneaky', email: 'sneaky@teamflow.example', password: 'GoodPassword1', role: 'ADMIN' });

    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('MEMBER');
  });

  it('rejects a duplicate email with 409', async () => {
    await createUser({ email: 'taken@teamflow.example' });
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'Copy', email: 'TAKEN@teamflow.example', password: 'GoodPassword1' });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });

  it('returns 400 with field-level details for invalid input', async () => {
    const res = await request(app).post('/api/v1/auth/register').send({ name: '', email: 'not-an-email', password: 'short' });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    const fields = res.body.error.details.map((d: { field: string }) => d.field);
    expect(fields).toEqual(expect.arrayContaining(['name', 'email', 'password']));
  });

  it('rejects passwords longer than 72 bytes (bcrypt limit)', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'Long', email: 'long@teamflow.example', password: 'a'.repeat(73) });

    expect(res.status).toBe(400);
  });
});

describe('POST /api/v1/auth/login', () => {
  beforeEach(() => createUser({ email: 'leo@teamflow.example' }));

  it('logs in with correct credentials (email is case-insensitive)', async () => {
    const res = await request(app).post('/api/v1/auth/login').send({ email: ' LEO@teamflow.example ', password: TEST_PASSWORD });

    expect(res.status).toBe(200);
    expect(res.body.user.email).toBe('leo@teamflow.example');
    expect(getRefreshCookie(res.headers['set-cookie'])).toBeDefined();
  });

  it('returns the SAME generic error for a wrong password and an unknown email', async () => {
    const wrongPassword = await request(app).post('/api/v1/auth/login').send({ email: 'leo@teamflow.example', password: 'WrongPassword1' });
    const unknownEmail = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'nobody@teamflow.example', password: 'WrongPassword1' });

    expect(wrongPassword.status).toBe(401);
    expect(unknownEmail.status).toBe(401);
    expect(wrongPassword.body).toEqual(unknownEmail.body); // attacker learns nothing
  });

  it('returns 400 for malformed JSON', async () => {
    const res = await request(app).post('/api/v1/auth/login').set('Content-Type', 'application/json').send('{"email": ');

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });
});

describe('GET /api/v1/auth/me', () => {
  it('returns the current user for a valid access token', async () => {
    await createUser({ email: 'me@teamflow.example', name: 'Me Myself' });
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'me@teamflow.example', password: TEST_PASSWORD });

    const res = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${login.body.accessToken}`);

    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ name: 'Me Myself', email: 'me@teamflow.example' });
  });

  it('returns 401 without a token', async () => {
    const res = await request(app).get('/api/v1/auth/me');
    expect(res.status).toBe(401);
  });

  it('returns 401 for a garbage token', async () => {
    const res = await request(app).get('/api/v1/auth/me').set('Authorization', 'Bearer not.a.token');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('INVALID_ACCESS_TOKEN');
  });
});

describe('refresh token flow', () => {
  async function loginAndGetCookie() {
    await createUser({ email: 'sam@teamflow.example' });
    const res = await request(app).post('/api/v1/auth/login').send({ email: 'sam@teamflow.example', password: TEST_PASSWORD });
    return getRefreshCookie(res.headers['set-cookie'])!;
  }

  it('issues a new access token AND a new refresh token (rotation)', async () => {
    const oldCookie = await loginAndGetCookie();

    const res = await request(app).post('/api/v1/auth/refresh').set('Cookie', `refresh_token=${oldCookie}`);

    expect(res.status).toBe(200);
    expect(typeof res.body.accessToken).toBe('string');
    const newCookie = getRefreshCookie(res.headers['set-cookie']);
    expect(newCookie).toBeDefined();
    expect(newCookie).not.toBe(oldCookie);
  });

  it('stores only a hash of the refresh token in the database', async () => {
    const cookie = await loginAndGetCookie();
    const rows = await prisma.refreshToken.findMany();

    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).not.toBe(cookie);
  });

  it('detects reuse of an old (rotated) token and revokes ALL sessions of that user', async () => {
    const stolenCookie = await loginAndGetCookie();

    // Legitimate refresh: stolenCookie is now revoked, newCookie is the valid one
    const first = await request(app).post('/api/v1/auth/refresh').set('Cookie', `refresh_token=${stolenCookie}`);
    const newCookie = getRefreshCookie(first.headers['set-cookie'])!;

    // Attacker replays the old token
    const replay = await request(app).post('/api/v1/auth/refresh').set('Cookie', `refresh_token=${stolenCookie}`);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('REFRESH_TOKEN_REUSED');

    // As a safety measure the newest token is revoked too: user must log in again
    const afterReuse = await request(app).post('/api/v1/auth/refresh').set('Cookie', `refresh_token=${newCookie}`);
    expect(afterReuse.status).toBe(401);
  });

  it('on a public demo with shared logins, an old token is refused but the other visitors stay logged in', async () => {
    const old = await loginAndGetCookie();
    const first = await request(app).post('/api/v1/auth/refresh').set('Cookie', `refresh_token=${old}`);
    const otherVisitor = getRefreshCookie(first.headers['set-cookie'])!;
    env.SHARED_DEMO_LOGINS = true;
    try {
      const replay = await request(app).post('/api/v1/auth/refresh').set('Cookie', `refresh_token=${old}`);
      expect([replay.status, replay.body.error.code]).toEqual([401, 'REFRESH_TOKEN_REUSED']);
      expect((await request(app).post('/api/v1/auth/refresh').set('Cookie', `refresh_token=${otherVisitor}`)).status).toBe(200);
    } finally {
      env.SHARED_DEMO_LOGINS = false;
    }
  });

  it('rejects an expired refresh token', async () => {
    const cookie = await loginAndGetCookie();
    await prisma.refreshToken.updateMany({ data: { expiresAt: new Date(Date.now() - 1000) } });

    const res = await request(app).post('/api/v1/auth/refresh').set('Cookie', `refresh_token=${cookie}`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('REFRESH_TOKEN_EXPIRED');
  });

  it('returns 401 when there is no cookie at all', async () => {
    const res = await request(app).post('/api/v1/auth/refresh');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('NO_REFRESH_TOKEN');
  });
});

describe('POST /api/v1/auth/logout', () => {
  it('revokes the refresh token so it can no longer be used', async () => {
    await createUser({ email: 'hana@teamflow.example' });
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'hana@teamflow.example', password: TEST_PASSWORD });
    const cookie = getRefreshCookie(login.headers['set-cookie'])!;

    const logout = await request(app).post('/api/v1/auth/logout').set('Cookie', `refresh_token=${cookie}`);
    expect(logout.status).toBe(204);

    const refresh = await request(app).post('/api/v1/auth/refresh').set('Cookie', `refresh_token=${cookie}`);
    expect(refresh.status).toBe(401);
  });
});

describe('rate limiting', () => {
  it('limits all API requests per minute, but never the health check', async () => {
    const limited = createApp({ apiRateLimitPerMinute: 3 });
    const statuses: number[] = [];
    for (let i = 0; i < 4; i++) statuses.push((await request(limited).get('/api/v1/projects')).status);
    expect(statuses).toEqual([401, 401, 401, 429]);
    expect((await request(limited).get('/api/v1/health')).status).toBe(200);
  });

  it('blocks login attempts after the limit with 429', async () => {
    const limitedApp = createApp({ authRateLimitMax: 3 });
    const attempt = () => request(limitedApp).post('/api/v1/auth/login').send({ email: 'x@teamflow.example', password: 'wrong' });

    for (let i = 0; i < 3; i++) {
      expect((await attempt()).status).toBe(401);
    }
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(blocked.body.error.code).toBe('TOO_MANY_REQUESTS');
  });
});
