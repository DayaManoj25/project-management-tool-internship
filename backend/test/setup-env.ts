import { getTestDatabaseUrl } from './test-database-url';

// Runs before each test file, BEFORE the app code is imported, so that
// src/config/env.ts and src/db/prisma.ts read these test values.
process.env.DATABASE_URL = getTestDatabaseUrl();
process.env.NODE_ENV = 'test';
process.env.JWT_ACCESS_SECRET = 'test-secret-that-is-at-least-32-characters-long';
process.env.JWT_ACCESS_EXPIRES_IN = '15m';
process.env.REFRESH_TOKEN_TTL_DAYS = '7';
process.env.COOKIE_SECURE = 'false';
process.env.CORS_ORIGINS = 'http://allowed.example';
process.env.LOG_LEVEL = 'silent'; // keep test output readable
