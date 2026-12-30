import { type Job, type JobsOptions, Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { sharedEnv } from '../config/shared-env';
import { runAttachmentCleanup } from './attachment-cleanup';
import { runDailyDigest } from './daily-digest';
import { runLeaveBalanceReset } from './leave-balance-reset';
import { runOverdueAlerts } from './overdue-alerts';

// BACKGROUND JOBS with BullMQ.
//
// A QUEUE is a to-do list stored in Redis. Someone ADDS jobs (the scheduler,
// or an admin clicking "run now"); a separate WORKER process (src/worker.ts)
// takes them one by one and runs them. Redis keeps the list, so jobs survive
// restarts, and several workers could share one queue.
//
// Why a separate process? A job that loops over every task and user must not
// slow down API requests, and a crash in a job must not take the API down.

export const QUEUE_NAME = 'teamflow-jobs';

// Every job type: what it runs, and when (a cron pattern; none = on demand only)
export const JOBS = {
  'overdue-alerts': { cron: () => sharedEnv.OVERDUE_ALERTS_CRON, run: () => runOverdueAlerts() },
  'daily-digest': { cron: () => sharedEnv.DAILY_DIGEST_CRON, run: () => runDailyDigest() },
  'leave-balance-reset': {
    cron: () => sharedEnv.LEAVE_RESET_CRON,
    // { year } lets an admin prepare next year in advance
    run: (data: { year?: number }) => runLeaveBalanceReset(new Date(), data.year),
  },
  'attachment-cleanup': { cron: () => sharedEnv.ATTACHMENT_CLEANUP_CRON, run: () => runAttachmentCleanup() },
} satisfies Record<string, { cron: () => string; run: (data: { year?: number }) => Promise<object> }>;

export type JobName = keyof typeof JOBS;
export const isJobName = (name: string): name is JobName => Object.hasOwn(JOBS, name);

// A failing job gets 3 attempts in total, waiting 10 s, then 20 s (exponential
// backoff: a database blip has time to recover). That's only safe because
// every job is IDEMPOTENT (dedupe keys, ON CONFLICT DO NOTHING).
// Old results are trimmed so Redis doesn't grow forever.
export const jobOptions: JobsOptions = {
  attempts: 3,
  backoff: { type: 'exponential', delay: 10_000 },
  removeOnComplete: { count: 50 },
  removeOnFail: { count: 100 },
};

// The worker's handler: run the job its name points to. The returned summary
// (e.g. { notified: 3 }) is stored with the job, visible in GET /admin/jobs.
export async function processJob(job: Job) {
  if (!isJobName(job.name)) throw new Error(`Unknown job "${job.name}"`);
  return JOBS[job.name].run(job.data ?? {});
}

// BullMQ needs maxRetriesPerRequest: null: a blocking "wait for the next job"
// command must not give up after a few retries while Redis restarts.
export function redisConnection(url: string) {
  return new Redis(url, { maxRetriesPerRequest: null });
}

// Make Redis match the code: "upsert" (create or update) every schedule, so
// restarting the worker (or running two) never duplicates one and a changed
// cron pattern in .env replaces the old one; and REMOVE schedules for jobs
// that no longer exist (renamed or deleted in the code). Schedules live in
// Redis, not in the code, so without this they would keep firing forever.
export async function scheduleJobs(queue: Queue) {
  for (const stale of await queue.getJobSchedulers()) {
    if (!isJobName(stale.key)) await queue.removeJobScheduler(stale.key);
  }
  for (const [name, job] of Object.entries(JOBS)) {
    await queue.upsertJobScheduler(name, { pattern: job.cron(), tz: sharedEnv.JOBS_TIMEZONE }, { name, opts: jobOptions });
  }
}

// ---- Used by the API (admin endpoints) ----
// The API only ADDS jobs and reads their status; it never runs them.

let api: { queue: Queue; connection: Redis } | null = null;

export function jobsQueue(): Queue | null {
  if (!sharedEnv.REDIS_URL) return null;
  if (!api) {
    const connection = redisConnection(sharedEnv.REDIS_URL);
    api = { queue: new Queue(QUEUE_NAME, { connection }), connection };
  }
  return api.queue;
}

// BullMQ doesn't close a connection it was GIVEN, so we close ours too
export async function closeJobsQueue() {
  const current = api;
  api = null;
  if (current) {
    await current.queue.close();
    await current.connection.quit();
  }
}
