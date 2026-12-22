import { createApp } from './app';
import { prisma } from './db/prisma';

// Read the port from an environment variable so Docker/hosting can choose it;
// fall back to 4000 for local development.
const PORT = Number(process.env.PORT) || 4000;

const app = createApp();

const server = app.listen(PORT, () => {
  console.log(`TeamFlow API listening on http://localhost:${PORT}`);
});

// Graceful shutdown.
// `docker stop` sends SIGTERM ("please stop"). Inside a container our app is
// process #1, and Node ignores SIGTERM by default for process #1, so Docker
// would wait 10 seconds and then force-kill it (SIGKILL).
// Here we stop accepting new requests, let in-flight ones finish, close the
// database connections cleanly, then exit.
function shutdown(signal: string) {
  console.log(`${signal} received, shutting down gracefully...`);
  server.close(async () => {
    console.log('HTTP server closed.');
    await prisma.$disconnect();
    console.log('Database connections closed.');
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT')); // Ctrl + C
