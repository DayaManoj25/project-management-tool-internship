import express from 'express';

// app.ts only BUILDS the Express app; it does not start listening on a port.
// Keeping "build" and "start" separate lets tests (added later with Supertest)
// import the app and send fake requests to it without opening a real port.
export function createApp() {
  const app = express();

  // Parse JSON request bodies so route handlers can read req.body.
  app.use(express.json());

  // Health check: a tiny endpoint that answers "I'm alive".
  // Docker (Step 3) will call this to decide whether the container is healthy.
  app.get('/api/v1/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  return app;
}
