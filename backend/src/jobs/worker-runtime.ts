import { Emitter } from '@socket.io/redis-emitter';
import { Queue, Worker } from 'bullmq';
import { sharedEnv } from '../config/shared-env';
import { subscribe } from '../events/bus';
import { logger } from '../lib/logger';
import { userRoom } from '../realtime/rooms';
import { QUEUE_NAME, processJob, redisConnection, scheduleJobs } from './queue';

// Everything the worker process runs, as a function, so tests can start a
// real worker too. src/worker.ts calls it and handles shutdown signals.
export async function startWorker(redisUrl: string, { schedule = true } = {}) {
  // Each BullMQ object gets its own connection: the worker's one blocks while
  // waiting for jobs, so it can't be shared with anything else.
  const queueConnection = redisConnection(redisUrl);
  const workerConnection = redisConnection(redisUrl);
  const emitterConnection = redisConnection(redisUrl);

  const queue = new Queue(QUEUE_NAME, { connection: queueConnection });

  // LIVE UPDATES FROM ANOTHER PROCESS. Jobs create notifications here, but the
  // browsers are connected to the API server. The event bus is in-process, so
  // on its own it would never reach them. The Socket.IO Redis EMITTER
  // publishes "send this to room user:7" into Redis; the API's Redis adapter
  // picks it up and delivers it to that user's open tabs.
  const emitter = new Emitter(emitterConnection);
  const stopForwarding = subscribe('notifications.changed', ({ userIds }) => {
    if (userIds.length) emitter.to(userIds.map(userRoom)).emit('notifications:changed');
  });

  // concurrency 1: these jobs are short and touch the same tables; one at a
  // time keeps the database load predictable.
  const worker = new Worker(QUEUE_NAME, processJob, { connection: workerConnection, concurrency: 1 });
  worker.on('completed', (job, result) => logger.info({ job: job.name, id: job.id, result }, 'Job completed'));
  worker.on('failed', (job, err) =>
    logger.error({ job: job?.name, id: job?.id, attempt: job?.attemptsMade, err }, 'Job failed (BullMQ retries it if attempts are left)'),
  );
  worker.on('error', (err) => logger.error({ err }, 'Worker error'));

  if (schedule) {
    await scheduleJobs(queue);
    const schedules = (await queue.getJobSchedulers()).map((s) => `${s.key}: ${s.pattern}`);
    logger.info({ timezone: sharedEnv.JOBS_TIMEZONE, schedules }, 'Worker ready, waiting for jobs');
  }

  return {
    worker,
    queue,
    // Graceful: worker.close() stops taking new jobs and WAITS for the running
    // one to finish, so a deploy never kills a job halfway. (If the process is
    // killed anyway, BullMQ notices the job's lock expired and runs it again
    // later; idempotent jobs make that harmless.)
    async close() {
      stopForwarding();
      await worker.close();
      await queue.close();
      await Promise.all([queueConnection.quit(), workerConnection.quit(), emitterConnection.quit()]);
    },
  };
}
