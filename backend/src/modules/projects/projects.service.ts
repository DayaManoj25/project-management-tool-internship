import { prisma } from '../../db/prisma';
import { serializableTransaction } from '../../db/transaction';
import { Prisma } from '../../generated/prisma/client';
import { pageToSkipTake } from '../../lib/schemas';
import type { AuthUser } from '../../middleware/authenticate';
import { publish } from '../../events/bus';
import { logActivity } from '../activity/activity.service';
import { assertCanManageWorkspace } from '../workspaces/workspaces.service';
import { projectDetailFields } from './project.fields';
import { assertProjectPermission, assertProjectWritable } from './project.permissions';
import type { CreateProjectInput, ListProjectsQuery, UpdateProjectInput } from './projects.schemas';

type ProjectDetail = Prisma.ProjectGetPayload<{ select: typeof projectDetailFields }>;

// Adds "myRole" (OWNER / MEMBER / null) so the frontend knows which buttons to show.
// (The SERVER still checks every action: hiding a button is not security.)
function withMyRole(user: AuthUser, project: ProjectDetail) {
  const myRole = project.members.find((m) => m.userId === user.id)?.projectRole ?? null;
  return { ...project, myRole };
}

// GET /projects: only the projects you are a member of (admins: all).
// The membership filter is part of the SQL query, so other projects' rows
// never leave the database. Forgetting this filter in a list endpoint is a
// classic data leak, so tests check it.
export async function listProjects(user: AuthUser, { workspaceId, status, search, page, pageSize }: ListProjectsQuery) {
  const where: Prisma.ProjectWhereInput = {
    ...(user.role !== 'ADMIN' && { members: { some: { userId: user.id } } }),
    ...(workspaceId && { workspaceId }),
    ...(status && { status }),
    ...(search && { name: { contains: search, mode: 'insensitive' } }),
  };

  // Same snapshot for the rows and the total (see users.service.ts)
  const [rows, total] = await prisma.$transaction(
    [
      prisma.project.findMany({
        where,
        select: {
          id: true,
          name: true,
          description: true,
          status: true,
          createdAt: true,
          updatedAt: true,
          workspace: { select: { id: true, name: true } },
          // only MY membership row, to compute myRole
          members: { where: { userId: user.id }, select: { projectRole: true } },
          // COUNT(*) done by the database, not by loading every member/task
          _count: { select: { members: true, tasks: true } },
        },
        orderBy: [{ name: 'asc' }, { id: 'asc' }],
        ...pageToSkipTake(page, pageSize),
      }),
      prisma.project.count({ where }),
    ],
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );

  const projects = rows.map(({ members, ...project }) => ({ ...project, myRole: members[0]?.projectRole ?? null }));
  return { projects, page, pageSize, total };
}

export async function getProject(user: AuthUser, id: number) {
  await assertProjectPermission(user, id, 'project:view');
  const project = await prisma.project.findUniqueOrThrow({ where: { id }, select: projectDetailFields });
  return withMyRole(user, project);
}

// Workspace owner or admin creates a project; the creator becomes its OWNER,
// so every project starts with at least one owner.
export async function createProject(user: AuthUser, { workspaceId, name, description }: CreateProjectInput) {
  await assertCanManageWorkspace(user, workspaceId);
  // NESTED CREATE: the project row and the creator's membership row are
  // inserted together (no project without an owner, even for a moment),
  // and the history entry in the same transaction.
  const project = await prisma.$transaction(async (tx) => {
    const created = await tx.project.create({
      data: {
        workspaceId,
        name,
        description: description ?? null,
        members: { create: { userId: user.id, projectRole: 'OWNER' } },
      },
      select: projectDetailFields,
    });
    await logActivity(tx, {
      actorId: user.id,
      action: 'project.created',
      entityType: 'project',
      entityId: created.id,
      projectId: created.id,
      metadata: { name },
    });
    return created;
  });
  return withMyRole(user, project);
}

// Edit name/description, archive ("status": "ARCHIVED") or un-archive ("ACTIVE").
export async function updateProject(user: AuthUser, id: number, data: UpdateProjectInput) {
  // Check and change in ONE serializable transaction: e.g. an edit can't sneak
  // in right after someone else archived the project, and a just-removed owner
  // can't edit (see project-members.service.ts for the full reasoning).
  const project = await serializableTransaction(async (tx) => {
    const { status } = await assertProjectPermission(user, id, 'project:edit', tx);
    // An archived project is read-only; the only allowed change is to
    // un-archive it (which may come with other edits in the same request).
    if (data.status !== 'ACTIVE') assertProjectWritable(status);
    const before = await tx.project.findUniqueOrThrow({ where: { id }, select: { name: true, description: true } });
    const updated = await tx.project.update({ where: { id }, data, select: projectDetailFields });

    // History: archive/un-archive as their own entries, other edits as "updated"
    const log = (action: 'project.updated' | 'project.archived' | 'project.unarchived', metadata: Prisma.InputJsonObject) =>
      logActivity(tx, { actorId: user.id, action, entityType: 'project', entityId: id, projectId: id, metadata });
    if (data.status && data.status !== status)
      await log(data.status === 'ARCHIVED' ? 'project.archived' : 'project.unarchived', { name: updated.name });
    const changes: Record<string, Prisma.InputJsonValue> = {};
    if (data.name !== undefined && data.name !== before.name) changes.name = { from: before.name, to: data.name };
    if (data.description !== undefined && (data.description ?? null) !== before.description) changes.description = { changed: true };
    if (Object.keys(changes).length > 0) await log('project.updated', { name: updated.name, changes });
    return updated;
  });
  await publish('project.changed', { actorId: user.id, projectId: id, taskId: null, kind: 'project.updated' });
  return withMyRole(user, project);
}
