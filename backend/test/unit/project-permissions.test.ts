import type { ProjectRole, Role } from '../../src/generated/prisma/client';
import { canPerform, type ProjectAction } from '../../src/modules/projects/project.permissions';

// UNIT test of the permission table: a pure function, so no database needed.
// it.each runs the same test once per row: the table below IS the spec.

const user = (role: Role) => ({ id: 1, role });

type Row = [Role, ProjectRole | null, ProjectAction, boolean];

const rows: Row[] = [
  // ADMIN can do everything, even in projects they are not a member of
  ['ADMIN', null, 'project:view', true],
  ['ADMIN', null, 'project:edit', true],
  ['ADMIN', null, 'task:delete', true],
  // Project OWNER: full control of their project
  ['MEMBER', 'OWNER', 'project:view', true],
  ['MEMBER', 'OWNER', 'project:edit', true],
  ['MEMBER', 'OWNER', 'project:manageMembers', true],
  ['MEMBER', 'OWNER', 'task:write', true],
  ['MEMBER', 'OWNER', 'task:delete', true],
  ['MEMBER', 'OWNER', 'comment:moderate', true],
  // Project MEMBER: view and work on tasks, but not manage the project
  ['MEMBER', 'MEMBER', 'project:view', true],
  ['MEMBER', 'MEMBER', 'task:write', true],
  ['MEMBER', 'MEMBER', 'project:edit', false],
  ['MEMBER', 'MEMBER', 'project:manageMembers', false],
  ['MEMBER', 'MEMBER', 'task:delete', false],
  ['MEMBER', 'MEMBER', 'comment:moderate', false],
  ['ADMIN', null, 'comment:moderate', true],
  // A global MANAGER gets no extra power inside someone else's project
  ['MANAGER', 'MEMBER', 'project:edit', false],
  ['MANAGER', null, 'project:view', false],
  // Not a member at all: nothing
  ['MEMBER', null, 'project:view', false],
  ['MEMBER', null, 'task:write', false],
];

describe('canPerform (project permission table)', () => {
  it.each(rows)('global %s with project role %s -> %s = %s', (role, projectRole, action, expected) => {
    expect(canPerform(user(role), projectRole, action)).toBe(expected);
  });
});
