import { prisma } from '../../db/prisma';
import { serializableTransaction } from '../../db/transaction';
import type { Prisma } from '../../generated/prisma/client';
import { AppError, notFound } from '../../lib/errors';
import { userSummaryFields } from '../tasks/task.fields';
import { getAllReports } from './org-chart.service';
import type { AddTeamMemberInput, CreateTeamInput, UpdateTeamInput, UpdateTeamMemberInput } from './teams.schemas';

// Teams and reporting lines.
//  - READ: any logged-in user (it's the company directory / org chart)
//  - WRITE: admins only (org structure is an HR-style function; enforced on the routes)
// Rules:
//  - a person is in at most ONE team (team_members.user_id is the primary key)
//  - the team lead is always a member of their team, and can't be removed
//    while they are the lead
//  - "reports to" must be another team member, and must not create a LOOP
//    (A -> B -> A). Checked inside a serializable transaction: two admins
//    could otherwise set A -> B and B -> A at the same moment, each change
//    looking fine on its own (write skew, as in Steps 8 and 9a).

type Tx = Prisma.TransactionClient;

const memberFields = {
  userId: true,
  designation: true,
  joinedAt: true,
  user: { select: userSummaryFields },
  reportsTo: { select: { user: { select: userSummaryFields } } },
} satisfies Prisma.TeamMemberSelect;

const teamDetailFields = {
  id: true,
  name: true,
  createdAt: true,
  lead: { select: userSummaryFields },
  members: { select: memberFields, orderBy: [{ user: { name: 'asc' } }, { userId: 'asc' }] },
} satisfies Prisma.TeamSelect;

type MemberRow = Prisma.TeamMemberGetPayload<{ select: typeof memberFields }>;

// { reportsTo: { user: {...} } } -> { reportsTo: {...} } (simpler for the client)
function toMemberDto({ reportsTo, ...member }: MemberRow) {
  return { ...member, reportsTo: reportsTo?.user ?? null };
}

const err = (status: number, code: string, message: string) => new AppError(status, code, message);

async function findTeamOrThrow(tx: Tx, id: number) {
  const team = await tx.team.findUnique({ where: { id }, select: { id: true, leadId: true } });
  if (!team) throw notFound('Team not found');
  return team;
}

async function assertNameFree(tx: Tx, name: string, exceptTeamId?: number) {
  const other = await tx.team.findUnique({ where: { name }, select: { id: true } });
  if (other && other.id !== exceptTeamId) throw err(409, 'TEAM_NAME_TAKEN', 'A team with this name already exists');
}

// The user exists and is in no team yet
async function assertJoinable(tx: Tx, userId: number) {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { teamMembership: { select: { teamId: true } } } });
  if (!user) throw notFound('User not found');
  if (user.teamMembership) throw err(409, 'ALREADY_IN_TEAM', 'This user is already in a team; remove them there first');
}

// A manager must be a team member (in any team): the chart only contains members
async function assertValidManager(tx: Tx, managerId: number) {
  const manager = await tx.teamMember.findUnique({ where: { userId: managerId }, select: { userId: true } });
  if (!manager) throw err(400, 'INVALID_MANAGER', 'The manager must be a member of a team');
}

// ---- Teams ----

export function listTeams() {
  return prisma.team.findMany({
    select: { id: true, name: true, createdAt: true, lead: { select: userSummaryFields }, _count: { select: { members: true } } },
    orderBy: [{ name: 'asc' }, { id: 'asc' }],
  });
}

export async function getTeam(id: number) {
  const team = await prisma.team.findUnique({ where: { id }, select: teamDetailFields });
  if (!team) throw notFound('Team not found');
  return { ...team, members: team.members.map(toMemberDto) };
}

export async function createTeam({ name, leadId, leadDesignation }: CreateTeamInput) {
  const { id } = await serializableTransaction(async (tx) => {
    await assertNameFree(tx, name);
    await assertJoinable(tx, leadId);
    // Team + the lead's membership in ONE insert (nested create): there is
    // never a team whose lead isn't a member.
    return tx.team.create({
      data: { name, leadId, members: { create: { userId: leadId, designation: leadDesignation } } },
      select: { id: true },
    });
  });
  return getTeam(id);
}

export async function updateTeam(id: number, { name, leadId }: UpdateTeamInput) {
  await serializableTransaction(async (tx) => {
    await findTeamOrThrow(tx, id);
    if (name !== undefined) await assertNameFree(tx, name, id);
    if (leadId !== undefined) {
      const member = await tx.teamMember.findUnique({ where: { userId: leadId }, select: { teamId: true } });
      if (member?.teamId !== id) throw err(400, 'LEAD_NOT_MEMBER', 'The new lead must be a member of this team');
    }
    await tx.team.update({ where: { id }, data: { name, leadId } });
  });
  return getTeam(id);
}

// Members are deleted with the team (cascade); people who reported to them
// move to the top of the chart (SET NULL on the foreign key).
export async function deleteTeam(id: number) {
  await serializableTransaction(async (tx) => {
    await findTeamOrThrow(tx, id);
    await tx.team.delete({ where: { id } });
  });
}

// ---- Members ----

export function addMember(teamId: number, { userId, designation, reportsToUserId }: AddTeamMemberInput) {
  return serializableTransaction(async (tx) => {
    await findTeamOrThrow(tx, teamId);
    await assertJoinable(tx, userId);
    // A NEW member has no reports yet, so they can't create a loop
    if (reportsToUserId !== null) await assertValidManager(tx, reportsToUserId);
    const member = await tx.teamMember.create({
      data: { teamId, userId, designation, reportsToUserId },
      select: memberFields,
    });
    return toMemberDto(member);
  });
}

export function updateMember(teamId: number, userId: number, { designation, reportsToUserId }: UpdateTeamMemberInput) {
  return serializableTransaction(async (tx) => {
    const member = await tx.teamMember.findUnique({ where: { userId }, select: { teamId: true } });
    if (member?.teamId !== teamId) throw notFound('This user is not a member of the team');

    if (reportsToUserId !== undefined && reportsToUserId !== null) {
      if (reportsToUserId === userId) throw err(400, 'REPORTING_CYCLE', 'A person cannot report to themselves');
      await assertValidManager(tx, reportsToUserId);
      // The new manager must not be anywhere BELOW this person in the chart
      if ((await getAllReports(tx, userId)).includes(reportsToUserId)) {
        throw err(400, 'REPORTING_CYCLE', 'This would create a reporting loop: the new manager reports to this person');
      }
    }

    const updated = await tx.teamMember.update({
      where: { userId },
      data: { designation, reportsToUserId },
      select: memberFields,
    });
    return toMemberDto(updated);
  });
}

export function removeMember(teamId: number, userId: number) {
  return serializableTransaction(async (tx) => {
    const team = await findTeamOrThrow(tx, teamId);
    const member = await tx.teamMember.findUnique({ where: { userId }, select: { teamId: true } });
    if (member?.teamId !== teamId) throw notFound('This user is not a member of the team');
    if (team.leadId === userId) throw err(409, 'TEAM_LEAD', 'Choose a new team lead before removing this person');
    // Their direct reports now report to nobody (SET NULL), they are not deleted
    await tx.teamMember.delete({ where: { userId } });
  });
}
