import cookieParser from 'cookie-parser';
import express from 'express';
import { env } from './config/env';
import { prisma } from './db/prisma';
import { errorHandler, notFoundHandler } from './middleware/error-handler';
import { createAuthRouter } from './modules/auth/auth.routes';

export interface AppOptions {
  // Tests pass a high limit so many logins in a row don't hit the rate limiter
  authRateLimitMax?: number;
}

// app.ts only BUILDS the Express app; it does not start listening on a port.
// Keeping "build" and "start" separate lets tests (Supertest) import the app
// and send fake requests to it without opening a real port.
export function createApp(options: AppOptions = {}) {
  const app = express();

  // We run behind ONE proxy (Nginx in prod, Vite in dev). Trusting it makes
  // req.ip the REAL client IP from X-Forwarded-For, so rate limiting counts
  // per user, not "everyone = the proxy's IP".
  app.set('trust proxy', 1);

  // Parse JSON request bodies (max 100 kB) so handlers can read req.body.
  app.use(express.json({ limit: '100kb' }));
  // Parse the Cookie header so handlers can read req.cookies (refresh token).
  app.use(cookieParser());

  // Health check: answers "am I alive AND can I reach the database?"
  // Docker calls this to decide whether the container is healthy.
  // If the database is down we return 503 (Service Unavailable), so Docker
  // marks the backend unhealthy instead of pretending everything is fine.
  app.get('/api/v1/health', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`; // cheapest possible query
      res.json({ status: 'ok', database: 'up', timestamp: new Date().toISOString() });
    } catch {
      res.status(503).json({ status: 'error', database: 'down', timestamp: new Date().toISOString() });
    }
  });

  // Feature modules, each with its own router
  app.use(
    '/api/v1/auth',
    createAuthRouter({ rateLimitMax: options.authRateLimitMax ?? env.AUTH_RATE_LIMIT_MAX }),
  );

  // Must come AFTER all routes: unmatched URLs -> 404, thrown errors -> JSON
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
