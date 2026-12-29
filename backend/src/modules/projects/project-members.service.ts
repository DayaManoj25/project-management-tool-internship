import { serializableTransaction } from '../../db/transaction';
import { publish } from '../../events/bus';
import { logActivity } from '../activity/activity.service';
import type { Prisma, ProjectRole } from '../../generated/prisma/client';
import { AppError, notFound } from '../../lib/errors';
import type { AuthUser } from '../../middleware/authenticate';
import { projectMemberFields } from './project.fields';
import { assertProjectPermission, assertProjectWritable } from './project.permissions';
import type { AddMemberInput } from './projects.schemas';

// Managing who is in a project. The key business rule:
//
//   EVERY PROJECT KEEPS AT LEAST ONE OWNER.
//
// (Without an owner, nobody except an admin could ever manage the project again.)
//
// Why every write below runs in a SERIALIZABLE transaction, with the permission
// check INSIDE it:
//   Project has exactly two owners, Maya and Omar. At the same millisecond,
//   Maya demotes Omar and Omar demotes Maya. Each request alone sees
//   "2 owners, removing 1 leaves 1: fine", and both would succeed, leaving
//   ZERO owners. This is "write skew", the same race as two admins demoting
//   each other in Step 8. Serializable isolation makes Postgres abort one of
//   the two; serializableTransaction retries it, and the retry now sees the
//   other change: the actor is no longer an owner (403) or the target is the
//   last owner (409). Either way the project keeps an owner.

const LAST_OWNER_MESSAGE = 'A project must keep at least one owner; make someone else an owner first';

function lastOwner() {
  return new AppError(409, 'LAST_OWNER', LAST_OWNER_MESSAGE);
}

async function findMembership(tx: Prisma.TransactionClient, projectId: number, userId: number) {
  const membership = await tx.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId } },
    select: { projectRole: true },
  });
  if (!membership) {
    throw notFound('This user is not a member of the project');
  }
  return membership;
}

function countOwners(tx: Prisma.TransactionClient, projectId: number) {
  return tx.projectMember.count({ where: { projectId, projectRole: 'OWNER' } });
}

export async function addMember(actor: AuthUser, projectId: number, { userId, projectRole }: AddMemberInput) {
  const member = await serializableTransaction(async (tx) => {
    const { status } = await assertProjectPermission(actor, projectId, 'project:manageMembers', tx);
    assertProjectWritable(status);

    // Not secret: any logged-in user can already list the user directory.
    const user = await tx.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) {
      throw notFound('User not found');
    }
    const existing = await tx.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } } });
    if (existing) {
      throw new AppError(409, 'ALREADY_MEMBER', 'This user is already a member of the project');
    }

    const member = await tx.projectMember.create({ data: { projectId, userId, projectRole }, select: projectMemberFields });
    await logActivity(tx, {
      actorId: actor.id,
      action: 'member.added',
      entityType: 'member',
      entityId: userId,
      projectId,
      metadata: { user: { id: userId, name: member.user.name }, role: projectRole },
    });
    return member;
  });
  await publish('project.changed', { actorId: actor.id, projectId, taskId: null, kind: 'member.added', memberId: userId });
  return member;
}

export async function updateMemberRole(actor: AuthUser, projectId: number, userId: number, projectRole: ProjectRole) {
  const member = await serializableTransaction(async (tx) => {
    const { status } = await assertProjectPermission(actor, projectId, 'project:manageMembers', tx);
    assertProjectWritable(status);

    const membership = await findMembership(tx, projectId, userId);
    const isDemotingAnOwner = membership.projectRole === 'OWNER' && projectRole !== 'OWNER';
    if (isDemotingAnOwner && (await countOwners(tx, projectId)) <= 1) {
      throw lastOwner();
    }

    const updated = await tx.projectMember.update({
      where: { projectId_userId: { projectId, userId } },
      data: { projectRole },
      select: projectMemberFields,
    });
    if (membership.projectRole !== projectRole) {
      await logActivity(tx, {
        actorId: actor.id,
        action: 'member.role_changed',
        entityType: 'member',
        entityId: userId,
        projectId,
        metadata: { user: { id: userId, name: updated.user.name }, from: membership.projectRole, to: projectRole },
      });
    }
    return updated;
  });
  // Their role decides which buttons they see (e.g. a VIEWER can't drag cards)
  await publish('project.changed', { actorId: actor.id, projectId, taskId: null, kind: 'member.updated', memberId: userId });
  return member;
}

// Owners (and admins) remove anyone; any member may remove THEMSELVES (leave).
export async function removeMember(actor: AuthUser, projectId: number, userId: number) {
  const isLeaving = actor.id === userId;
  await serializableTransaction(async (tx) => {
    const { status } = await assertProjectPermission(
      actor,
      projectId,
      isLeaving ? 'project:view' : 'project:manageMembers',
      tx,
    );
    assertProjectWritable(status);

    const membership = await findMembership(tx, projectId, userId);
    if (membership.projectRole === 'OWNER' && (await countOwners(tx, projectId)) <= 1) {
      throw lastOwner();
    }

    const { name } = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true } });
    await tx.projectMember.delete({ where: { projectId_userId: { projectId, userId } } });
    await logActivity(tx, {
      actorId: actor.id,
      action: 'member.removed',
      entityType: 'member',
      entityId: userId,
      projectId,
      metadata: { user: { id: userId, name }, left: isLeaving },
    });
    // Their tasks in this project become unassigned: a task must never be
    // assigned to someone who can no longer even see it.
    await tx.task.updateMany({ where: { projectId, assigneeId: userId }, data: { assigneeId: null } });
  });
  // Live updates also take the removed person out of the project's channel
  await publish('project.changed', { actorId: actor.id, projectId, taskId: null, kind: 'member.removed', memberId: userId });
}
