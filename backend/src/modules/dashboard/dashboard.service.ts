import { prisma } from '../../db/prisma';
import { startOfTodayUtc, weekOf } from '../../lib/dates';
import { Prisma, type TaskStatus } from '../../generated/prisma/client';
import type { AuthUser } from '../../middleware/authenticate';
import { peopleOutBetween } from '../leave/leave.service';
import { userSummaryFields } from '../tasks/task.fields';

// GET /dashboard: numbers for the home page, computed by the DATABASE.
//
// Scope:
//  - only ACTIVE projects the user is a member of (admins: all active projects)
//  - only top-level tasks (the cards on the board); subtasks are steps inside a card
//
// "Overdue" = due date before TODAY (UTC calendar day) and not DONE.
// (Due dates are calendar dates; the server compares in UTC, the same way it stores them.)

const STATUSES: TaskStatus[] = ['TODO', 'IN_PROGRESS', 'IN_REVIEW', 'DONE'];
const OVERDUE_LIST_LIMIT = 10;

// Moved to lib/dates.ts (shared with leave and tasks); re-exported for existing imports
export { startOfTodayUtc };

export async function getDashboard(user: AuthUser) {
  const visibleProjects: Prisma.ProjectWhereInput = {
    status: 'ACTIVE',
    ...(user.role !== 'ADMIN' && { members: { some: { userId: user.id } } }),
  };
  const boardTasks: Prisma.TaskWhereInput = { project: visibleProjects, parentTaskId: null };
  const overdueWhere: Prisma.TaskWhereInput = { ...boardTasks, status: { not: 'DONE' }, dueDate: { lt: startOfTodayUtc() } };

  // Six queries in ONE transaction at REPEATABLE READ: they all see the same
  // snapshot, so the numbers add up even if someone moves a card meanwhile.
  // groupBy = SQL "GROUP BY": the database counts, instead of us loading
  // every task and counting in JavaScript.
  const [byStatus, byProjectAndStatus, projects, overdueCount, overdueTasks, myOpenTasks] = await prisma.$transaction(
    [
      prisma.task.groupBy({ by: ['status'], where: boardTasks, _count: { _all: true }, orderBy: { status: 'asc' } }),
      prisma.task.groupBy({
        by: ['projectId', 'status'],
        where: boardTasks,
        _count: { _all: true },
        orderBy: [{ projectId: 'asc' }, { status: 'asc' }],
      }),
      prisma.project.findMany({ where: visibleProjects, select: { id: true, name: true }, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
      prisma.task.count({ where: overdueWhere }),
      prisma.task.findMany({
        where: overdueWhere,
        select: {
          id: true,
          title: true,
          status: true,
          priority: true,
          dueDate: true,
          project: { select: { id: true, name: true } },
          assignee: { select: userSummaryFields },
        },
        orderBy: [{ dueDate: 'asc' }, { id: 'asc' }], // most overdue first
        take: OVERDUE_LIST_LIMIT,
      }),
      prisma.task.count({ where: { ...boardTasks, assigneeId: user.id, status: { not: 'DONE' } } }),
    ],
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );

  const thisWeek = weekOf(new Date());

  // Every status appears, even with 0 tasks (a chart needs all four bars)
  const tasksByStatus = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<TaskStatus, number>;
  for (const row of byStatus) tasksByStatus[row.status] = row._count._all;

  const projectProgress = projects.map((project) => {
    const rows = byProjectAndStatus.filter((r) => r.projectId === project.id);
    const total = rows.reduce((sum, r) => sum + r._count._all, 0);
    const done = rows.find((r) => r.status === 'DONE')?._count._all ?? 0;
    return { ...project, total, done, percentDone: total ? Math.round((done / total) * 100) : 0 };
  });

  return {
    tasksByStatus,
    totals: {
      open: STATUSES.filter((s) => s !== 'DONE').reduce((sum, s) => sum + tasksByStatus[s], 0),
      done: tasksByStatus.DONE,
      overdue: overdueCount,
      myOpen: myOpenTasks,
    },
    projects: projectProgress,
    overdueTasks, // the 10 most overdue; totals.overdue has the full count
    // Approved leave overlapping this Monday..Sunday (dates only, never the type)
    week: { start: thisWeek.start, end: thisWeek.end },
    outThisWeek: await peopleOutBetween(thisWeek.start, thisWeek.end),
  };
}
