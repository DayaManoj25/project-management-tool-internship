import { prisma } from '../../db/prisma';
import type { Prisma, ProjectRole, ProjectStatus } from '../../generated/prisma/client';
import { AppError, forbidden, notFound } from '../../lib/errors';
import type { AuthUser } from '../../middleware/authenticate';

// PROJECT-LEVEL permissions: what a user may do INSIDE one project.
// Two layers decide it:
//   1. global role (users.role):                 ADMIN may do everything
//   2. project role (project_members.project_role): OWNER or MEMBER
//
//   action                 | ADMIN | OWNER | MEMBER | not a member
//   -----------------------|-------|-------|--------|-------------
//   project:view           |  yes  |  yes  |  yes   |  no (404)
//   project:edit (+archive)|  yes  |  yes  |  no    |  no (404)
//   project:manageMembers  |  yes  |  yes  |  no    |  no (404)
//   task:write             |  yes  |  yes  |  yes   |  no (404)
//   task:delete            |  yes  |  yes  |  no*   |  no (404)
//   comment:moderate       |  yes  |  yes  |  no    |  no (404)
//
// * a MEMBER may still delete tasks THEY created (reporter rule, see
//   tasks/task.permissions.ts), and edit/delete their OWN comments.
//
// A global MANAGER has no special powers inside a project: they need to be
// its OWNER (they become OWNER of every project they create, in Step 9).

export type ProjectAction =
  | 'project:view'
  | 'project:edit'
  | 'project:manageMembers'
  | 'task:write' // create, edit, move tasks and comment on them
  | 'task:delete' // delete ANY task in the project
  | 'comment:moderate'; // delete ANY comment in the project

// The whole policy as DATA: easy to read, review and test in one place,
// instead of if-statements scattered across route handlers.
const PROJECT_ROLE_PERMISSIONS: Record<ProjectRole, ReadonlySet<ProjectAction>> = {
  OWNER: new Set([
    'project:view',
    'project:edit',
    'project:manageMembers',
    'task:write',
    'task:delete',
    'comment:moderate',
  ]),
  MEMBER: new Set(['project:view', 'task:write']),
};

// Pure function (no database, no HTTP): same input -> same answer.
// projectRole is null when the user is not a member of the project.
export function canPerform(user: AuthUser, projectRole: ProjectRole | null, action: ProjectAction): boolean {
  if (user.role === 'ADMIN') return true;
  if (!projectRole) return false;
  return PROJECT_ROLE_PERMISSIONS[projectRole].has(action);
}

// Loads the user's membership and throws if the action is not allowed.
//  - can't even VIEW the project -> 404 Not Found, exactly like a project that
//    doesn't exist, so outsiders can't discover which project IDs exist
//  - can view but not do THIS   -> 403 Forbidden
// `db` is the normal client by default; WRITES pass their transaction (`tx`)
// so the permission check and the change happen atomically (see
// project-members.service.ts for why that matters).
export async function assertProjectPermission(
  user: AuthUser,
  projectId: number,
  action: ProjectAction,
  db: Prisma.TransactionClient = prisma,
) {
  const project = await db.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      status: true,
      workspaceId: true,
      members: { where: { userId: user.id }, select: { projectRole: true } },
    },
  });

  const projectRole = project?.members[0]?.projectRole ?? null;

  if (!project || !canPerform(user, projectRole, 'project:view')) {
    throw notFound('Project not found');
  }
  if (!canPerform(user, projectRole, action)) {
    throw forbidden('Your role in this project does not allow this action');
  }

  return { projectId: project.id, status: project.status, workspaceId: project.workspaceId, projectRole };
}

// ARCHIVED projects are READ-ONLY: their data stays visible, but nothing in
// them can change (settings, members, and in Step 9b tasks) until an owner
// un-archives the project. 409 Conflict = "valid request, but it conflicts
// with the current state of the resource".
export function assertProjectWritable(status: ProjectStatus) {
  if (status === 'ARCHIVED') {
    throw new AppError(409, 'PROJECT_ARCHIVED', 'This project is archived; un-archive it to make changes');
  }
}
