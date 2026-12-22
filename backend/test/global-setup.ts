import { execSync } from 'node:child_process';
import { Client } from 'pg';
import { getTestDatabaseUrl } from './test-database-url';

// Runs ONCE before the whole test suite:
//  1. create the test database if it doesn't exist yet
//  2. apply all migrations to it (same migrations as dev/prod -> same structure)
export default async function globalSetup() {
  const testUrl = new URL(getTestDatabaseUrl());
  const dbName = testUrl.pathname.slice(1);

  // Connect to the default "postgres" database to be able to CREATE DATABASE
  const adminUrl = new URL(testUrl);
  adminUrl.pathname = '/postgres';
  const admin = new Client({ connectionString: adminUrl.toString() });
  await admin.connect();
  const { rowCount } = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
  if (!rowCount) {
    // Database names can't be query parameters; dbName comes from our own config.
    await admin.query(`CREATE DATABASE "${dbName}"`);
  }
  await admin.end();

  execSync('npx prisma migrate deploy', {
    env: { ...process.env, DATABASE_URL: testUrl.toString(), PRISMA_HIDE_UPDATE_MESSAGE: 'true' },
    stdio: 'ignore',
  });
}
