import type { Express } from 'express';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/db/prisma';
import { operations } from '../src/docs/openapi';

// API DOCUMENTATION: served, valid in shape, and IN SYNC with the code:
// every documented route exists, and every real route is documented.

const app = createApp({ authRateLimitMax: 1000 });
afterAll(() => prisma.$disconnect());

// Every route Express really has, as "METHOD /path/{param}" (without /api/v1).
// Express 5 keeps each layer's original path in `rawPath`.
interface Layer {
  rawPath?: string;
  route?: { path: string; methods: Record<string, boolean> };
  handle: { stack?: Layer[] };
}
function realRoutes(express: Express): string[] {
  const found: string[] = [];
  const walk = (stack: Layer[], prefix: string) => {
    for (const layer of stack) {
      if (layer.route) {
        const path = prefix + (layer.route.path === '/' && prefix ? '' : layer.route.path);
        for (const method of Object.keys(layer.route.methods)) found.push(`${method.toUpperCase()} ${path}`);
      } else if (layer.handle.stack && typeof layer.rawPath === 'string') {
        walk(layer.handle.stack, prefix + layer.rawPath);
      }
    }
  };
  walk((express as unknown as { router: { stack: Layer[] } }).router.stack, '');
  return found
    .filter((r) => r.includes(' /api/v1/'))
    .map((r) => r.replace(' /api/v1', ' ').replace(/:(\w+)/g, '{$1}'))
    .sort((a, b) => a.localeCompare(b));
}

const documented = operations.map((op) => `${op.method.toUpperCase()} ${op.path}`).sort((a, b) => a.localeCompare(b));

describe('API documentation', () => {
  it('documents exactly the routes the API has (nothing missing, nothing invented)', () => {
    expect(documented).toEqual(realRoutes(app));
    expect(documented.length).toBeGreaterThan(60);
  });

  it('serves a valid OpenAPI 3.1 document with request schemas taken from the validation code', async () => {
    const res = await request(app).get('/api/docs/openapi.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toBe('3.1.0');
    const login = res.body.paths['/auth/login'].post;
    expect(login.security).toEqual([]); // public
    expect(login.requestBody.content['application/json'].schema).toEqual(
      expect.objectContaining({ type: 'object', required: ['email', 'password'] }),
    );
    // path parameters and query parameters are described too
    const tasks = res.body.paths['/projects/{id}/tasks'].get;
    expect(tasks.parameters.map((p: { name: string; in: string }) => `${p.in}:${p.name}`)).toEqual(
      expect.arrayContaining(['path:id', 'query:status', 'query:search']),
    );
    expect(res.body.paths['/tasks/{taskId}/attachments'].post.requestBody.content).toHaveProperty('multipart/form-data');
  });

  it('every documented route answers (no "route not found")', async () => {
    for (const op of operations) {
      const url = '/api/v1' + op.path.replace('{name}', 'overdue-alerts').replace(/\{\w+\}/g, '1');
      const res = await request(app)[op.method](url);
      expect([`${op.method} ${url}`, res.body?.error?.message ?? '']).not.toEqual([
        `${op.method} ${url}`,
        expect.stringMatching(/^Route /),
      ]);
    }
  });

  it('serves the interactive page at /api/docs', async () => {
    const res = await request(app).get('/api/docs/');
    expect(res.status).toBe(200);
    expect(res.text).toContain('swagger-ui');
    expect(res.text).toContain('TeamFlow API docs');
  });
});
