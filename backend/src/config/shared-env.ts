import path from 'node:path';
import { z } from 'zod';

// Settings used by BOTH processes: the API server and the background worker.
// The API-only settings (token secret, cookies, CORS...) live in env.ts.
// Splitting them means the worker never needs, or gets, the token-signing
// secret: each process only receives the secrets it really uses
// (principle of least privilege).
//
// Like env.ts, this is validated once at startup: a wrong value stops the
// process with a clear message instead of failing later.

// A BullMQ repeat pattern: 5 cron fields, e.g. "0 8 * * *" = every day at 08:00
const cron = z.string().regex(/^\S+( \S+){4}$/, 'must be a cron pattern with 5 fields, e.g. "0 8 * * *"');

const sharedSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  // How much to log. Unset = "info" (tests: "silent", to keep test output clean).
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),

  // Redis: the job queue (BullMQ) and live updates across processes.
  // Optional for the API: without it, live updates work within one process
  // and the admin "run job now" endpoint answers 503. The worker requires it.
  REDIS_URL: z.url({ protocol: /^rediss?$/ }).optional(),

  // When the scheduled jobs run (cron patterns, in JOBS_TIMEZONE)
  OVERDUE_ALERTS_CRON: cron.default('0 8 * * *'), // daily 08:00
  DAILY_DIGEST_CRON: cron.default('0 7 * * 1-5'), // weekdays 07:00
  LEAVE_RESET_CRON: cron.default('5 0 1 1 *'), // 1 January 00:05
  ATTACHMENT_CLEANUP_CRON: cron.default('30 3 * * *'), // daily 03:30
  JOBS_TIMEZONE: z.string().default('UTC'),

  // Folder for uploaded task attachments (a Docker volume in production)
  UPLOAD_DIR: z
    .string()
    .default('uploads')
    .transform((dir) => path.resolve(dir)),
});

const parsed = sharedSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment variables:');
  for (const issue of parsed.error.issues) {
    console.error(`  ${issue.path.join('.')}: ${issue.message}`);
  }
  process.exit(1);
}

export const sharedEnv = {
  ...parsed.data,
  LOG_LEVEL: parsed.data.LOG_LEVEL ?? (parsed.data.NODE_ENV === 'test' ? 'silent' : 'info'),
};
