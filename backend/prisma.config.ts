// Prisma CLI settings (Prisma 7+). Used by commands like `prisma migrate` and `prisma generate`.
// The app itself connects in src/db/prisma.ts.
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
    // Command run by `prisma db seed`
    seed: 'tsx prisma/seed.ts',
  },
  datasource: {
    // In Docker, Compose provides DATABASE_URL (see docker-compose.yml).
    // `prisma generate` (during the image build) doesn't connect to a database,
    // so a missing URL there is fine.
    url: process.env.DATABASE_URL ?? '',
  },
});
