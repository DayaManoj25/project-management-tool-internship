import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { JOBS, isJobName, jobOptions, jobsQueue } from '../../jobs/queue';
import { AppError, notFound } from '../../lib/errors';
import { authenticate } from '../../middleware/authenticate';
import { requireRole } from '../../middleware/require-role';
import { parseOrThrow } from '../../middleware/validate';

// /api/v1/admin/jobs: admins can see the background jobs and run one now
// (handy for demos and for "the 08:00 run failed, run it again").
// The API only ADDS a job to the queue; the worker process runs it.

export const runBody = z.object({ year: z.number().int().min(2000).max(2100).optional() }).strict();

function queueOrThrow() {
  const queue = jobsQueue();
  if (!queue) throw new AppError(503, 'JOBS_UNAVAILABLE', 'Background jobs are not configured (REDIS_URL is not set)');
  return queue;
}

export function createAdminJobsRouter() {
  const router = Router();
  router.use(authenticate, requireRole('ADMIN'));

  // Schedules (with their next run) and the latest results
  router.get('/', async (_req: Request, res: Response) => {
    const queue = queueOrThrow();
    const [schedulers, recent, counts] = await Promise.all([
      queue.getJobSchedulers(),
      // Not 'delayed': those are the NEXT scheduled runs (shown as nextRunAt)
      queue.getJobs(['completed', 'failed', 'active', 'waiting'], 0, 19),
      queue.getJobCounts('waiting', 'active', 'delayed', 'completed', 'failed'),
    ]);
    res.json({
      schedules: Object.keys(JOBS).map((name) => {
        const s = schedulers.find((x) => x.key === name || x.name === name);
        return { name, pattern: s?.pattern ?? null, timezone: s?.tz ?? null, nextRunAt: s?.next ? new Date(s.next).toISOString() : null };
      }),
      counts,
      recent: await Promise.all(
        recent
          .filter(Boolean)
          .sort((a, b) => b.timestamp - a.timestamp)
          .map(async (job) => ({
            id: job.id,
            name: job.name,
            state: await job.getState(),
            attempts: job.attemptsMade,
            createdAt: new Date(job.timestamp).toISOString(),
            finishedAt: job.finishedOn ? new Date(job.finishedOn).toISOString() : null,
            result: job.returnvalue ?? null,
            error: job.failedReason ?? null,
          })),
      ),
    });
  });

  // Run a job now (same options as the scheduled runs: retries, trimming)
  router.post('/:name/run', async (req: Request, res: Response) => {
    const { name } = req.params as { name: string };
    if (!isJobName(name)) throw notFound(`Unknown job "${name}"`);
    const data = parseOrThrow(runBody, req.body ?? {});
    const job = await queueOrThrow().add(name, data, jobOptions);
    res.status(202).json({ job: { id: job.id, name } }); // 202 Accepted: queued, not done yet
  });

  return router;
}
