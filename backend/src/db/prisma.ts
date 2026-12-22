import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../generated/prisma/client';

// ONE shared PrismaClient for the whole app.
// Each PrismaClient keeps a pool of open database connections; creating a new
// client per request would quickly exhaust Postgres' connection limit.
//
// Prisma 7 talks to Postgres through a "driver adapter": PrismaPg uses the
// standard `pg` Node.js driver under the hood.
const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  // Fail fast with a clear message instead of a confusing error later.
  throw new Error('DATABASE_URL environment variable is not set');
}

export const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});
