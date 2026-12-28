import { prisma } from '../../db/prisma';
import type { Prisma, ProjectRole } from '../../generated/prisma/client';
import { forbidden, notFound } from '../../lib/errors';
import type { AuthUser } from '../../middleware/authenticate';
import { canPerform } from '../projects/project.permissions';

// Task routes use the task id (/tasks/42), not the project id, so we look up
// which project the task belongs to and apply that project's permission table.
//
//   view   = may see the project           (else 404)
//   write  = task:write                    (else 403)
//   delete = task:delete (owners, admins) OR "I created this task" (reporter)

export type TaskAction = 'view' | 'write' | 'delete';

// REPORTER RULE: whoever created a task may delete it, as long as they can
// still work in the project. Owners and admins may delete any task.
export function canDeleteTask(user: AuthUser, projectRole: ProjectRole | null, reporterId: number): boolean {
  return (
    canPerform(user, projectRole, 'task:delete') ||
    (reporterId === user.id && canPerform(user, projectRole, 'task:write'))
  );
}

export async function assertTaskPermission(
  user: AuthUser,
  taskId: number,
  action: TaskAction,
  db: Prisma.TransactionClient = prisma,
) {
  // ONE query: the task, its project's status, and MY membership in that project
  const task = await db.task.findUnique({
    where: { id: taskId },
    select: {
      id: true,
      projectId: true,
      parentTaskId: true,
      reporterId: true,
      status: true,
      project: {
        select: {
          status: true,
          workspaceId: true,
          members: { where: { userId: user.id }, select: { projectRole: true } },
        },
      },
    },
  });

  const projectRole = task?.project.members[0]?.projectRole ?? null;

  // A task in a project you can't see gets the SAME answer as a task that
  // doesn't exist (and the same message), so task ids can't be probed.
  if (!task || !canPerform(user, projectRole, 'project:view')) {
    throw notFound('Task not found');
  }

  const allowed =
    action === 'view' ||
    (action === 'write' && canPerform(user, projectRole, 'task:write')) ||
    (action === 'delete' && canDeleteTask(user, projectRole, task.reporterId));
  if (!allowed) {
    throw forbidden(
      action === 'delete'
        ? 'Only the task creator, a project owner or an admin can delete this task'
        : 'Your role in this project does not allow this action',
    );
  }

  return { task, projectRole, projectStatus: task.project.status, workspaceId: task.project.workspaceId };
}
