import { Prisma } from '../generated/prisma/client';
import { conflict } from '../lib/errors';
import { prisma } from './prisma';

type Tx = Prisma.TransactionClient;

// Postgres error codes meaning "this transaction collided with another one,
// running it again will probably work":
//   40001 serialization_failure, 40P01 deadlock_detected
const RETRYABLE_SQLSTATES = new Set(['40001', '40P01']);

// Prisma reports these collisions in two shapes (found by a test that fires
// concurrent transactions; confirmed in Prisma's source):
//  - PrismaClientKnownRequestError with code P2034, when a query INSIDE the
//    transaction fails
//  - the raw driver error with the Postgres code in cause.originalCode, when
//    the COMMIT fails (the most common case for serializable conflicts)
function isRetryableConflict(err: unknown): boolean {
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    return err.code === 'P2034';
  }
  const originalCode = (err as { cause?: { originalCode?: unknown } } | null)?.cause?.originalCode;
  return typeof originalCode === 'string' && RETRYABLE_SQLSTATES.has(originalCode);
}

// Runs `work` in a SERIALIZABLE transaction: Postgres guarantees the outcome is
// the same as if concurrent transactions had run one after another, and aborts
// a transaction when that can't be guaranteed. The standard way to use
// serializable isolation is to simply RETRY the aborted transaction: the retry
// sees the other transaction's committed changes and decides again.
//
// Before each retry, WAIT a little (about 10, 20, 40, 80 ms). Retrying at once
// can collide with the same transaction again and again while it is still
// finishing, and use up every attempt within a few milliseconds. The wait is
// slightly random ("jitter"), so two losers don't wake up together and
// collide with each other.
const BASE_DELAY_MS = 10;
const backoff = (attempt: number) =>
  new Promise((resolve) => setTimeout(resolve, BASE_DELAY_MS * 2 ** (attempt - 1) * (0.5 + Math.random())));

export async function serializableTransaction<T>(work: (tx: Tx) => Promise<T>, maxAttempts = 5): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await prisma.$transaction(work, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (err) {
      if (!isRetryableConflict(err)) throw err;
      if (attempt >= maxAttempts) {
        throw conflict('Another change happened at the same time; please try again', 'CONCURRENT_UPDATE');
      }
      await backoff(attempt);
    }
  }
}
