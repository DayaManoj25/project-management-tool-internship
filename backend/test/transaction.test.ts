import { prisma } from '../src/db/prisma';
import { serializableTransaction } from '../src/db/transaction';
import { Prisma } from '../src/generated/prisma/client';
import { updateUserRole } from '../src/modules/users/users.service';
import { createUser, resetDatabase } from './helpers';

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

// What Prisma throws when Postgres aborts a serializable transaction
// (shape observed while firing concurrent transactions at the real database)
const serializationFailure = () =>
  Object.assign(new Error('TransactionWriteConflict'), {
    cause: { originalCode: '40001', kind: 'TransactionWriteConflict' },
  });

describe('serializableTransaction', () => {
  it('retries after a serialization failure and then succeeds', async () => {
    let calls = 0;
    const result = await serializableTransaction(async () => {
      calls++;
      if (calls === 1) throw serializationFailure();
      return 'done';
    });
    expect(result).toBe('done');
    expect(calls).toBe(2);
  });

  it('also retries the other error shape (Prisma P2034)', async () => {
    let calls = 0;
    const result = await serializableTransaction(async () => {
      calls++;
      if (calls === 1) {
        throw new Prisma.PrismaClientKnownRequestError('Transaction failed due to a write conflict', {
          code: 'P2034',
          clientVersion: 'test',
        });
      }
      return 'done';
    });
    expect(result).toBe('done');
    expect(calls).toBe(2);
  });

  it('waits a little longer before each retry, and gives up after 5 attempts with 409 CONCURRENT_UPDATE', async () => {
    let calls = 0;
    const started = Date.now();
    await expect(
      serializableTransaction(async () => {
        calls++;
        throw serializationFailure();
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'CONCURRENT_UPDATE' });
    expect(calls).toBe(5);
    // At least half of 10 + 20 + 40 + 80 ms (the waits are random within limits).
    // Without waits, all attempts could collide with the same transaction.
    expect(Date.now() - started).toBeGreaterThanOrEqual(70);
  });

  it('does not retry ordinary errors', async () => {
    let calls = 0;
    await expect(
      serializableTransaction(async () => {
        calls++;
        throw new Error('bug');
      }),
    ).rejects.toThrow('bug');
    expect(calls).toBe(1);
  });
});

describe('concurrent role changes (real overlapping transactions)', () => {
  it('two admins demoting each other: exactly one wins, the other gets 403, never zero admins', async () => {
    // Called at the service level so both transactions truly overlap.
    // (Through HTTP, the second request is usually stopped earlier by the
    // fresh role check in authenticate, which never reaches this code.)
    for (let round = 0; round < 5; round++) {
      await resetDatabase();
      const a = await createUser({ email: 'a@teamflow.example', role: 'ADMIN' });
      const b = await createUser({ email: 'b@teamflow.example', role: 'ADMIN' });

      const results = await Promise.allSettled([updateUserRole(a, b.id, 'MEMBER'), updateUserRole(b, a.id, 'MEMBER')]);

      expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
      expect(rejected.reason).toMatchObject({ statusCode: 403 });
      expect(await prisma.user.count({ where: { role: 'ADMIN' } })).toBe(1);
    }
  }, 30_000);
});
