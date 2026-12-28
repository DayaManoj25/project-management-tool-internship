import { prisma } from '../../db/prisma';
import type { Prisma } from '../../generated/prisma/client';
import { forbidden, notFound } from '../../lib/errors';
import type { AuthUser } from '../../middleware/authenticate';

// A WORKSPACE is a top-level folder (e.g. "Engineering") that holds projects.
//
//   who                               | sees it | renames it / adds projects
//   ----------------------------------|---------|---------------------------
//   ADMIN                             |  yes    |  yes
//   the workspace owner               |  yes    |  yes
//   member of a project inside it     |  yes    |  no  (403)
//   anyone else                       |  no     |  no  (404, hidden)
//
// Creating a workspace needs a global ADMIN or MANAGER role (checked on the route).

const workspaceFields = {
  id: true,
  name: true,
  createdAt: true,
  owner: { select: { id: true, name: true } },
} satisfies Prisma.WorkspaceSelect;

// The filter that decides which workspaces a user may SEE. It is part of the
// database query itself, so a hidden workspace never even leaves the database
// (safer than loading everything and filtering in JavaScript).
function visibleTo(user: AuthUser): Prisma.WorkspaceWhereInput {
  if (user.role === 'ADMIN') return {};
  return {
    OR: [
      { ownerId: user.id },
      // "has SOME project that has SOME member with my id"
      { projects: { some: { members: { some: { userId: user.id } } } } },
    ],
  };
}

// No pagination: a company has a handful of workspaces (departments), not thousands.
export function listWorkspaces(user: AuthUser) {
  return prisma.workspace.findMany({
    where: visibleTo(user),
    select: workspaceFields,
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
}

export async function getWorkspace(user: AuthUser, id: number) {
  const workspace = await prisma.workspace.findFirst({ where: { id, ...visibleTo(user) }, select: workspaceFields });
  if (!workspace) {
    throw notFound('Workspace not found');
  }
  return workspace;
}

// Throws unless the user may manage this workspace (rename it, create projects
// in it). Hidden -> 404, visible but not the owner -> 403.
export async function assertCanManageWorkspace(user: AuthUser, id: number) {
  const workspace = await getWorkspace(user, id);
  if (user.role !== 'ADMIN' && workspace.owner.id !== user.id) {
    throw forbidden('Only the workspace owner or an admin can do this');
  }
  return workspace;
}

export function createWorkspace(user: AuthUser, name: string) {
  return prisma.workspace.create({ data: { name, ownerId: user.id }, select: workspaceFields });
}

export async function renameWorkspace(user: AuthUser, id: number, name: string) {
  await assertCanManageWorkspace(user, id);
  return prisma.workspace.update({ where: { id }, data: { name }, select: workspaceFields });
}
