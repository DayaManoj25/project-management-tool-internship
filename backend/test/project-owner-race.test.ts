import { prisma } from '../src/db/prisma';
import { removeMember, updateMemberRole } from '../src/modules/projects/project-members.service';
import { createProject, createUser, resetDatabase } from './helpers';

// CONCURRENCY test for the "every project keeps an owner" rule.
// Two owners act against EACH OTHER at the same moment. Without the
// serializable transaction, both requests would pass their checks and the
// project would end with ZERO owners (write skew).
//
// The loser's answer proves the permission is RE-CHECKED on every retry:
//  - demote race: the loser is no longer an owner        -> 403 Forbidden
//  - remove race: the loser is no longer even a member,
//    so the project is now hidden from them              -> 404 Not Found
// If the permission were checked only once, BEFORE the transaction, the retry
// would only notice "that's the last owner" and answer 409 instead.
// (Verified by mutation testing: moving the check out makes this test fail.)

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

async function twoOwners() {
  const a = await createUser({ email: 'a@teamflow.example', role: 'MANAGER' });
  const b = await createUser({ email: 'b@teamflow.example', role: 'MANAGER' });
  const project = await createProject([
    { userId: a.id, projectRole: 'OWNER' },
    { userId: b.id, projectRole: 'OWNER' },
  ]);
  return { a, b, project };
}

const owners = (projectId: number) => prisma.projectMember.count({ where: { projectId, projectRole: 'OWNER' } });

function expectOneWinner(results: PromiseSettledResult<unknown>[], loserStatus: number) {
  expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  const loser = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
  expect(loser.reason).toMatchObject({ statusCode: loserStatus });
}

describe('two owners acting against each other at the same time', () => {
  it('demote each other: exactly one succeeds, one owner remains (5 rounds)', async () => {
    for (let round = 0; round < 5; round++) {
      await resetDatabase();
      const { a, b, project } = await twoOwners();

      const results = await Promise.allSettled([
        updateMemberRole(a, project.id, b.id, 'MEMBER'),
        updateMemberRole(b, project.id, a.id, 'MEMBER'),
      ]);

      expectOneWinner(results, 403);
      expect(await owners(project.id)).toBe(1);
    }
  }, 30_000);

  it('remove each other: exactly one succeeds, one owner remains (5 rounds)', async () => {
    for (let round = 0; round < 5; round++) {
      await resetDatabase();
      const { a, b, project } = await twoOwners();

      const results = await Promise.allSettled([
        removeMember(a, project.id, b.id),
        removeMember(b, project.id, a.id),
      ]);

      expectOneWinner(results, 404);
      expect(await owners(project.id)).toBe(1);
      expect(await prisma.projectMember.count({ where: { projectId: project.id } })).toBe(1);
    }
  }, 30_000);
});
