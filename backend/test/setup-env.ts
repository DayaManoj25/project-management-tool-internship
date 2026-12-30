import os from 'node:os';
import path from 'node:path';
import { getTestDatabaseUrl } from './test-database-url';

// Runs before each test file, BEFORE the app code is imported, so that
// src/config/env.ts and src/db/prisma.ts read these test values.
process.env.DATABASE_URL = getTestDatabaseUrl();
process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'test-secret-that-is-at-least-32-characters-long';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.REFRESH_TOKEN_TTL_DAYS = '7';
process.env.COOKIE_SECURE = 'false';
process.env.API_RATE_LIMIT_PER_MINUTE = '100000'; // tests send far more requests than a person
process.env.CORS_ORIGINS = 'http://allowed.example';
process.env.LOG_LEVEL = 'silent'; // keep test output readable

// Redis (job queue, live updates across processes): the same server as dev,
// but database number 1, so tests never touch the dev queue (database 0).
const redisUrl = new URL(process.env.REDIS_URL ?? 'redis://localhost:6379');
redisUrl.pathname = '/1';
process.env.REDIS_URL = redisUrl.toString();
// Uploaded attachments go to a throwaway folder
process.env.UPLOAD_DIR = path.join(os.tmpdir(), 'teamflow-test-uploads');
