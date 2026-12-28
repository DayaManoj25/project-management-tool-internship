import type { ProjectRole, Role } from '../../src/generated/prisma/client';
import { canDeleteTask } from '../../src/modules/tasks/task.permissions';

// UNIT test of the reporter rule: who may delete a task (pure function).

const ME = 1;
const SOMEONE_ELSE = 2;
const user = (role: Role) => ({ id: ME, role });

type Row = [string, Role, ProjectRole | null, number, boolean];

const rows: Row[] = [
  ['member deletes a task they created', 'MEMBER', 'MEMBER', ME, true],
  ["member deletes someone else's task", 'MEMBER', 'MEMBER', SOMEONE_ELSE, false],
  ["owner deletes anyone's task", 'MEMBER', 'OWNER', SOMEONE_ELSE, true],
  ['admin (not a member) deletes any task', 'ADMIN', null, SOMEONE_ELSE, true],
  ['reporter who left the project', 'MEMBER', null, ME, false],
  ['global manager, member of the project, not the reporter', 'MANAGER', 'MEMBER', SOMEONE_ELSE, false],
];

describe('canDeleteTask (reporter rule)', () => {
  it.each(rows)('%s', (_name, role, projectRole, reporterId, expected) => {
    expect(canDeleteTask(user(role), projectRole, reporterId)).toBe(expected);
  });
});
