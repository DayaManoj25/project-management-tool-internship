import { createServer } from 'node:http';
import { createApp } from './app';
import { env } from './config/env';
import { prisma } from './db/prisma';
import { logger } from './lib/logger';
import { closeJobsQueue } from './jobs/queue';
import { attachRealtime } from './realtime/realtime';

// The port comes from the validated environment (env.ts) so Docker/hosting can
// choose it; it defaults to 4000.
const PORT = env.PORT;

const app = createApp();

// ONE HTTP server for both: Express answers normal requests, and Socket.IO
// takes over requests to /socket.io/ (live updates) on the same port.
const server = createServer(app);
const realtime = attachRealtime(server);

server.listen(PORT, () => {
  logger.info(`TeamFlow API listening on http://localhost:${PORT}`);
});

// Graceful shutdown.
// `docker stop` sends SIGTERM ("please stop"). Inside a container our app is
// process #1, and Node ignores SIGTERM by default for process #1, so Docker
// would wait 10 seconds and then force-kill it (SIGKILL).
// Here we stop accepting new requests, let in-flight ones finish, close the
// database connections cleanly, then exit.
let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info(`${signal} received, shutting down gracefully...`);
  // Closes the live-update connections AND the HTTP server. (server.close()
  // alone would wait for the open WebSockets, which never end by themselves,
  // until Docker force-kills us.)
  await realtime.close();
  await closeJobsQueue(); // the admin endpoints' Redis connection, if it was opened
  logger.info('HTTP server and live updates closed.');
  await prisma.$disconnect();
  logger.info('Database connections closed.');
  logger.flush(); // write out any buffered log lines before exiting
  process.exit(0);
}

process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT')); // Ctrl + C
