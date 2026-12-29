import express from 'express';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import { authenticate } from '../src/middleware/authenticate';
import { errorHandler } from '../src/middleware/error-handler';
import { requireRole } from '../src/middleware/require-role';
import { authHeader, createUser, resetDatabase } from './helpers';

// Security middleware: Helmet headers, CORS, request IDs, and guard behaviour.
// (setup-env.ts sets CORS_ORIGINS=http://allowed.example for these tests.)

const app = createApp();

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

describe('Helmet security headers', () => {
  it('adds protective headers and hides the X-Powered-By header', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(res.headers['strict-transport-security']).toContain('max-age=');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['x-powered-by']).toBeUndefined();
  });
});

describe('CORS', () => {
  it('allows a listed origin, including cookies (credentials)', async () => {
    const res = await request(app).get('/api/v1/health').set('Origin', 'http://allowed.example');
    expect(res.headers['access-control-allow-origin']).toBe('http://allowed.example');
    expect(res.headers['access-control-allow-credentials']).toBe('true');
  });

  it('gives an unlisted origin no CORS headers, so the browser blocks the response', async () => {
    const res = await request(app).get('/api/v1/health').set('Origin', 'http://evil.example');
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('answers a preflight (OPTIONS) request for a listed origin', async () => {
    const res = await request(app)
      .options('/api/v1/users/1/role')
      .set('Origin', 'http://allowed.example')
      .set('Access-Control-Request-Method', 'PATCH');
    expect(res.status).toBe(204);
    expect(res.headers['access-control-allow-methods']).toContain('PATCH');
  });
});

describe('request IDs', () => {
  it('generates an X-Request-Id for every response', async () => {
    const res = await request(app).get('/api/v1/health');
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/); // a UUID
  });

  it('reuses a safe incoming X-Request-Id (from Nginx) but replaces an unsafe one', async () => {
    const safe = await request(app).get('/api/v1/health').set('X-Request-Id', 'abc123-from-nginx');
    expect(safe.headers['x-request-id']).toBe('abc123-from-nginx');

    const unsafe = await request(app).get('/api/v1/health').set('X-Request-Id', 'bad id\twith "junk"');
    expect(unsafe.headers['x-request-id']).not.toBe('bad id\twith "junk"');
  });

  it('replaces IDs that are too long or only END with safe characters', async () => {
    const tooLong = 'a'.repeat(65);
    const res1 = await request(app).get('/api/v1/health').set('X-Request-Id', tooLong);
    expect(res1.headers['x-request-id']).not.toBe(tooLong);

    // catches a regex missing its ^ anchor
    const res2 = await request(app).get('/api/v1/health').set('X-Request-Id', '{fake}abc');
    expect(res2.headers['x-request-id']).not.toBe('{fake}abc');
  });
});

// Tiny app that only runs ONE middleware and shows what it put in req.user.
// Testing a middleware alone means no other guard can produce the same
// status code and make the test pass for the wrong reason.
function appWith(...middleware: express.RequestHandler[]) {
  const mini = express();
  mini.get('/whoami', ...middleware, (req, res) => {
    res.json(req.user);
  });
  mini.use(errorHandler);
  return mini;
}

describe('authenticate', () => {
  it('uses the role from the DATABASE, not the (possibly stale) role inside the token', async () => {
    const user = await createUser({ role: 'MEMBER' });
    // Token claims ADMIN (e.g. signed before a demotion)
    const staleToken = authHeader({ id: user.id, role: 'ADMIN' });

    const res = await request(appWith(authenticate)).get('/whoami').set('Authorization', staleToken);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id: user.id, role: 'MEMBER' });
  });

  it('rejects a valid token whose user was deleted', async () => {
    const user = await createUser();
    const token = authHeader(user);
    await prisma.user.delete({ where: { id: user.id } });

    const res = await request(appWith(authenticate)).get('/whoami').set('Authorization', token);
    expect(res.status).toBe(401);
    expect(res.body.error.message).toBe('User no longer exists');
  });
});

describe('requireRole', () => {
  const as =
    (role: 'ADMIN' | 'MANAGER' | 'MEMBER'): express.RequestHandler =>
    (req, _res, next) => {
      req.user = { id: 1, role };
      next();
    };

  it('returns 403 FORBIDDEN for a logged-in user without the required role', async () => {
    const res = await request(appWith(as('MEMBER'), requireRole('ADMIN'))).get('/whoami');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });

  it('lets any of several allowed roles through', async () => {
    const res = await request(appWith(as('MANAGER'), requireRole('ADMIN', 'MANAGER'))).get('/whoami');
    expect(res.status).toBe(200);
  });

  it('fails closed (401) if it is used without authenticate in front of it', async () => {
    const misconfigured = express();
    misconfigured.get('/admin-only', requireRole('ADMIN'), (_req, res) => {
      res.json({ secret: true });
    });
    misconfigured.use(errorHandler);

    const res = await request(misconfigured).get('/admin-only');
    expect(res.status).toBe(401);
    expect(res.body).not.toHaveProperty('secret');
  });
});

describe('error handling of bad requests', () => {
  it('answers 413 (not 500) for a body over the 100 kB limit', async () => {
    const res = await request(app)
      .post('/api/v1/auth/login')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ email: 'a@teamflow.example', password: 'x'.repeat(150_000) }));
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('health check', () => {
  it('returns 503 when the database is unreachable', async () => {
    const spy = jest.spyOn(prisma, '$queryRaw').mockRejectedValueOnce(new Error('connection refused'));
    const res = await request(app).get('/api/v1/health');
    spy.mockRestore();
    expect(res.status).toBe(503);
    expect(res.body).toMatchObject({ status: 'error', database: 'down' });
  });
});
