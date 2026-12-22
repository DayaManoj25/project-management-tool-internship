import { createApp } from './app';
import { env } from './config/env';
import { prisma } from './db/prisma';
import { logger } from './lib/logger';

// The port comes from the validated environment (env.ts) so Docker/hosting can
// choose it; it defaults to 4000.
const PORT = env.PORT;

const app = createApp();

const server = app.listen(PORT, () => {
  logger.info(`TeamFlow API listening on http://localhost:${PORT}`);
});

// Graceful shutdown.
// `docker stop` sends SIGTERM ("please stop"). Inside a container our app is
// process #1, and Node ignores SIGTERM by default for process #1, so Docker
// would wait 10 seconds and then force-kill it (SIGKILL).
// Here we stop accepting new requests, let in-flight ones finish, close the
// database connections cleanly, then exit.
function shutdown(signal: string) {
  logger.info(`${signal} received, shutting down gracefully...`);
  server.close(async () => {
    logger.info('HTTP server closed.');
    await prisma.$disconnect();
    logger.info('Database connections closed.');
    logger.flush(); // write out any buffered log lines before exiting
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT')); // Ctrl + C
