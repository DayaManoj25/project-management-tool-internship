import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { env } from './config/env';
import { prisma } from './db/prisma';
import { buildOpenApiDocument } from './docs/openapi';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { requestLogger } from './middleware/request-logger';
import { createAuthRouter } from './modules/auth/auth.routes';
import { createActivityRouter } from './modules/activity/activity.routes';
import { createAdminJobsRouter } from './modules/admin/jobs.routes';
import { createAttachmentsRouter } from './modules/attachments/attachments.routes';
import { createDashboardRouter } from './modules/dashboard/dashboard.routes';
import { createLeaveRouter } from './modules/leave/leave.routes';
import { createNotificationsRouter } from './modules/notifications/notifications.routes';
import { registerNotificationSubscribers } from './modules/notifications/notifications.service';
import { createProjectsRouter } from './modules/projects/projects.routes';
import { createTasksRouter } from './modules/tasks/tasks.routes';
import { createOrgChartRouter, createTeamsRouter } from './modules/teams/teams.routes';
import { createUsersRouter } from './modules/users/users.routes';
import { createWorkspacesRouter } from './modules/workspaces/workspaces.routes';

export interface AppOptions {
  // Tests pass a high limit so many logins in a row don't hit the rate limiter
  authRateLimitMax?: number;
  apiRateLimitPerMinute?: number;
}

// app.ts only BUILDS the Express app; it does not start listening on a port.
// Keeping "build" and "start" separate lets tests (Supertest) import the app
// and send fake requests to it without opening a real port.
export function createApp(options: AppOptions = {}) {
  const app = express();

  // We run behind a known number of proxies: Nginx in prod or Vite in dev (1),
  // plus Caddy for HTTPS when deployed (2). Each appends the address it saw to
  // X-Forwarded-For; trusting exactly that many hops makes req.ip the REAL
  // client IP, so rate limiting counts per user, not "everyone = the proxy's
  // IP". (Entries further back were sent by the client and could be fake.)
  app.set('trust proxy', env.TRUST_PROXY_HOPS);

  // ORDER MATTERS: middleware runs top to bottom for every request.

  // 1. Logging first, so EVERY request is logged (and gets a request ID),
  //    including ones rejected by the middleware below.
  app.use(requestLogger);

  // 2. Helmet: sets security-related HTTP response headers, e.g.
  //    X-Content-Type-Options: nosniff   (browser must not guess file types)
  //    Strict-Transport-Security         (use HTTPS only, once on HTTPS)
  //    X-Frame-Options / CSP frame-ancestors (page can't be embedded = no clickjacking)
  //    and REMOVES "X-Powered-By: Express" (don't advertise what we run).
  app.use(helmet());

  // 3. CORS: browsers block a page on site A from reading responses of API B,
  //    unless B says "A is allowed" (Access-Control-Allow-Origin). Only the
  //    origins listed in CORS_ORIGINS get that answer. credentials: true lets
  //    those sites send cookies (needed for the refresh-token cookie).
  app.use(cors({ origin: env.CORS_ORIGINS, credentials: true }));

  // 4. Parse JSON request bodies (max 100 kB) so handlers can read req.body.
  app.use(express.json({ limit: '100kb' }));
  // Parse the Cookie header so handlers can read req.cookies (refresh token).
  app.use(cookieParser());

  // Health check: answers "am I alive AND can I reach the database?"
  // Docker calls this to decide whether the container is healthy.
  // If the database is down we return 503 (Service Unavailable), so Docker
  // marks the backend unhealthy instead of pretending everything is fine.
  app.get('/api/v1/health', async (req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`; // cheapest possible query
      res.json({ status: 'ok', database: 'up', timestamp: new Date().toISOString() });
    } catch (err) {
      // Health requests are not auto-logged (too noisy), so log failures here:
      // otherwise an outage would leave no trace in the backend logs.
      req.log.error({ err }, 'Health check failed: database unreachable');
      res.status(503).json({ status: 'error', database: 'down', timestamp: new Date().toISOString() });
    }
  });

  // API documentation (OpenAPI 3.1): an interactive page at /api/docs, the
  // raw document at /api/docs/openapi.json (import it into Postman etc.).
  // Through Nginx/Vite it lives under /api/ like everything else.
  const openApiDocument = buildOpenApiDocument();
  app.get('/api/docs/openapi.json', (_req, res) => {
    res.json(openApiDocument);
  });
  app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiDocument, { customSiteTitle: 'TeamFlow API docs' }));

  // A general limit for everything below (login has its own, stricter one).
  // Not for the health check above: Docker and monitors must always get an answer.
  app.use(
    '/api/v1',
    rateLimit({
      windowMs: 60 * 1000,
      limit: options.apiRateLimitPerMinute ?? env.API_RATE_LIMIT_PER_MINUTE,
      standardHeaders: 'draft-8',
      legacyHeaders: false,
      handler: (_req, res) => {
        res.status(429).json({ error: { code: 'TOO_MANY_REQUESTS', message: 'Too many requests, please slow down' } });
      },
    }),
  );

  // Feature modules, each with its own router
  app.use('/api/v1/auth', createAuthRouter({ rateLimitMax: options.authRateLimitMax ?? env.AUTH_RATE_LIMIT_MAX }));
  // Activity feeds: /activity, /projects/:id/activity, /tasks/:id/activity
  app.use('/api/v1', createActivityRouter());
  app.use('/api/v1/users', createUsersRouter());
  app.use('/api/v1/workspaces', createWorkspacesRouter());
  app.use('/api/v1/projects', createProjectsRouter());
  // Before the tasks router: /tasks/:taskId/attachments has its own router
  app.use('/api/v1/tasks/:taskId/attachments', createAttachmentsRouter());
  app.use('/api/v1/tasks', createTasksRouter());
  app.use('/api/v1/dashboard', createDashboardRouter());
  app.use('/api/v1/teams', createTeamsRouter());
  app.use('/api/v1/org-chart', createOrgChartRouter());
  app.use('/api/v1', createLeaveRouter()); // /leave-types, /leave-requests, /leave-balances
  app.use('/api/v1/notifications', createNotificationsRouter());
  app.use('/api/v1/admin/jobs', createAdminJobsRouter()); // background jobs (admins)
  // Event subscribers that turn events into notifications (registered once)
  registerNotificationSubscribers();

  // Must come AFTER all routes: unmatched URLs -> 404, thrown errors -> JSON
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
