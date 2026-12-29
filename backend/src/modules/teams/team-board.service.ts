import { prisma } from '../../db/prisma';
import { Prisma } from '../../generated/prisma/client';
import { notFound } from '../../lib/errors';
import { startOfTodayUtc } from '../dashboard/dashboard.service';
import { usersOnLeave } from '../leave/leave.service';
import { userSummaryFields } from '../tasks/task.fields';

// GET /teams/:id/board: one card per team member with their WORKLOAD:
//   assigned (all their tasks), in progress, done, overdue (not done, due before today)
//
// What is counted: board cards (no subtasks) in ACTIVE projects, the same
// definition as the dashboard. Privacy: only NUMBERS leave the server here;
// which tasks they are is shown by GET /users/:id/tasks, filtered by what the
// viewer may see.

export async function getTeamBoard(teamId: number) {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: {
      id: true,
      name: true,
      leadId: true,
      members: {
        select: {
          designation: true,
          user: { select: { ...userSummaryFields, status: true } },
          reportsTo: { select: { user: { select: userSummaryFields } } },
        },
        orderBy: [{ user: { name: 'asc' } }, { userId: 'asc' }],
      },
    },
  });
  if (!team) throw notFound('Team not found');

  const memberIds = team.members.map((m) => m.user.id);
  const counted: Prisma.TaskWhereInput = {
    assigneeId: { in: memberIds },
    parentTaskId: null,
    project: { status: 'ACTIVE' },
  };

  // Two GROUP BY queries for the whole team (not 2 queries per member: no N+1),
  // read from one snapshot so the numbers agree with each other.
  const [byStatus, overdue] = await prisma.$transaction(
    [
      prisma.task.groupBy({
        by: ['assigneeId', 'status'],
        where: counted,
        _count: { _all: true },
        orderBy: [{ assigneeId: 'asc' }, { status: 'asc' }],
      }),
      prisma.task.groupBy({
        by: ['assigneeId'],
        where: { ...counted, status: { not: 'DONE' }, dueDate: { lt: startOfTodayUtc() } },
        _count: { _all: true },
        orderBy: { assigneeId: 'asc' },
      }),
    ],
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );

  // "On leave" comes from APPROVED leave covering today, not from a stored flag
  const onLeave = await usersOnLeave(memberIds);

  const countFor = (userId: number, status?: string) =>
    byStatus
      .filter((r) => r.assigneeId === userId && (status === undefined || r.status === status))
      .reduce((sum, r) => sum + r._count._all, 0);

  return {
    id: team.id,
    name: team.name,
    members: team.members.map(({ user, designation, reportsTo }) => ({
      user: { ...user, status: onLeave.has(user.id) ? ('ON_LEAVE' as const) : user.status },
      designation,
      isLead: user.id === team.leadId,
      reportsTo: reportsTo?.user ?? null,
      tasks: {
        assigned: countFor(user.id),
        inProgress: countFor(user.id, 'IN_PROGRESS'),
        done: countFor(user.id, 'DONE'),
        overdue: overdue.find((r) => r.assigneeId === user.id)?._count._all ?? 0,
      },
    })),
  };
}
