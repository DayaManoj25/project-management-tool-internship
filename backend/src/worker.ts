import { sharedEnv } from './config/shared-env';
import { prisma } from './db/prisma';
import { startWorker } from './jobs/worker-runtime';
import { logger } from './lib/logger';

// THE BACKGROUND WORKER: a second process built from the same image as the
// API, started with a different command (`node dist/src/worker.js`).
// It registers the schedules, then waits for jobs and runs them
// (see jobs/queue.ts and jobs/worker-runtime.ts).

async function main() {
  if (!sharedEnv.REDIS_URL) throw new Error('REDIS_URL must be set for the worker');
  const runtime = await startWorker(sharedEnv.REDIS_URL);

  let shuttingDown = false;
  async function shutdown(signal: string) {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`${signal} received, finishing the current job...`);
    await runtime.close();
    await prisma.$disconnect();
    logger.info('Worker stopped.');
    logger.flush();
    process.exit(0);
  }
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT')); // Ctrl + C
}

main().catch((err) => {
  logger.fatal({ err }, 'Worker failed to start');
  process.exit(1);
});
