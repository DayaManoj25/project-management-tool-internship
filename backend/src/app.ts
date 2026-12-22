import express from 'express';
import { prisma } from './db/prisma';

// app.ts only BUILDS the Express app; it does not start listening on a port.
// Keeping "build" and "start" separate lets tests (added later with Supertest)
// import the app and send fake requests to it without opening a real port.
export function createApp() {
  const app = express();

  // Parse JSON request bodies so route handlers can read req.body.
  app.use(express.json());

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

  return app;
}
