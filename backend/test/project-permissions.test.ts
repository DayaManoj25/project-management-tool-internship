import { prisma } from '../src/db/prisma';
import { assertProjectPermission } from '../src/modules/projects/project.permissions';
import { createProject, createUser, resetDatabase } from './helpers';

// INTEGRATION test: the permission check reads real memberships from Postgres.

beforeEach(resetDatabase);
afterAll(() => prisma.$disconnect());

async function setup() {
  const owner = await createUser({ email: 'owner@teamflow.example' });
  const member = await createUser({ email: 'member@teamflow.example' });
  const outsider = await createUser({ email: 'outsider@teamflow.example' });
  const admin = await createUser({ email: 'admin@teamflow.example', role: 'ADMIN' });
  const project = await createProject([
    { userId: owner.id, projectRole: 'OWNER' },
    { userId: member.id, projectRole: 'MEMBER' },
  ]);
  return { owner, member, outsider, admin, project };
}

describe('assertProjectPermission', () => {
  it('allows the owner to edit and returns their project role', async () => {
    const { owner, project } = await setup();
    await expect(assertProjectPermission(owner, project.id, 'project:edit')).resolves.toMatchObject({
      projectRole: 'OWNER',
    });
  });

  it('allows a member to work on tasks', async () => {
    const { member, project } = await setup();
    await expect(assertProjectPermission(member, project.id, 'task:write')).resolves.toMatchObject({
      projectRole: 'MEMBER',
    });
  });

  it('gives a member 403 for owner-only actions', async () => {
    const { member, project } = await setup();
    await expect(assertProjectPermission(member, project.id, 'project:manageMembers')).rejects.toMatchObject({
      statusCode: 403,
      code: 'FORBIDDEN',
    });
  });

  it('gives a non-member 404 (the project\'s existence is hidden)', async () => {
    const { outsider, project } = await setup();
    await expect(assertProjectPermission(outsider, project.id, 'project:view')).rejects.toMatchObject({
      statusCode: 404,
      code: 'NOT_FOUND',
    });
  });

  it('returns the same 404 for a project that does not exist', async () => {
    const { outsider } = await setup();
    await expect(assertProjectPermission(outsider, 999_999, 'project:view')).rejects.toMatchObject({
      statusCode: 404,
      code: 'NOT_FOUND',
    });
  });

  it('lets an ADMIN act in any project without being a member', async () => {
    const { admin, project } = await setup();
    await expect(assertProjectPermission(admin, project.id, 'task:delete')).resolves.toMatchObject({
      projectRole: null,
    });
  });
});
