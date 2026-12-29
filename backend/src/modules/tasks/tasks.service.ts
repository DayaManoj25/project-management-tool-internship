import { prisma } from '../../db/prisma';
import { serializableTransaction } from '../../db/transaction';
import type { Prisma } from '../../generated/prisma/client';
import { startOfTodayUtc } from '../../lib/dates';
import { AppError, notFound } from '../../lib/errors';
import type { AuthUser } from '../../middleware/authenticate';
import { assertProjectPermission, assertProjectWritable } from '../projects/project.permissions';
import { publish } from '../../events/bus';
import { logActivity } from '../activity/activity.service';
import { removeFile, storedPath } from '../attachments/storage';
import { approvedLeaveBetween } from '../leave/leave.service';
import { endOfColumn, findNeighbours, positionBetween, rebalanceColumn } from './task-ordering';
import { labelFields, taskDetailFields, taskListFields, toTaskDto } from './task.fields';
import { assertTaskPermission } from './task.permissions';
import type { CreateTaskInput, ListTasksQuery, MoveTaskInput, UpdateTaskInput } from './tasks.schemas';

type Tx = Prisma.TransactionClient;

// ---- Rules about the data a task points to ---------------------------------
// 400 (not 404): the TASK request is wrong, e.g. "assignee 7 isn't in this
// project". The messages don't reveal anything about other projects.

async function assertAssigneeIsMember(tx: Tx, projectId: number, userId: number) {
  const member = await tx.projectMember.findUnique({ where: { projectId_userId: { projectId, userId } } });
  if (!member) {
    throw new AppError(400, 'INVALID_ASSIGNEE', 'The assignee must be a member of this project');
  }
}

// Subtasks are ONE level deep (a subtask can't have subtasks) and must live in
// the same project as their parent. Keeps the UI and the queries simple.
async function assertValidParent(tx: Tx, projectId: number, parentTaskId: number) {
  const parent = await tx.task.findUnique({ where: { id: parentTaskId }, select: { projectId: true, parentTaskId: true } });
  if (!parent || parent.projectId !== projectId) {
    throw new AppError(400, 'INVALID_PARENT', 'The parent task was not found in this project');
  }
  if (parent.parentTaskId !== null) {
    throw new AppError(400, 'INVALID_PARENT', 'Subtasks cannot have their own subtasks');
  }
}

// Labels belong to a workspace; a task may only use its own workspace's labels.
async function assertLabelsInWorkspace(tx: Tx, workspaceId: number, labelIds: number[]) {
  const found = await tx.label.count({ where: { id: { in: labelIds }, workspaceId } });
  if (found !== labelIds.length) {
    throw new AppError(400, 'INVALID_LABEL', "Labels must belong to this project's workspace");
  }
}

// ---- Endpoints --------------------------------------------------------------

// The kanban board: top-level tasks only (subtasks are shown inside their
// parent), sorted by column (enum order TODO -> DONE), then card position.
// No pagination: a project board has tens or hundreds of cards and the UI
// needs all of them at once.
export async function listTasks(user: AuthUser, projectId: number, { status, priority, assigneeId, labelId, search }: ListTasksQuery) {
  await assertProjectPermission(user, projectId, 'project:view');
  const tasks = await prisma.task.findMany({
    where: {
      projectId,
      parentTaskId: null,
      ...(status && { status }),
      ...(priority && { priority }),
      ...(assigneeId && { assigneeId }),
      ...(labelId && { labels: { some: { labelId } } }),
      ...(search && { title: { contains: search, mode: 'insensitive' } }),
    },
    select: taskListFields,
    orderBy: [{ status: 'asc' }, { position: 'asc' }, { id: 'asc' }],
  });
  return tasks.map(toTaskDto);
}

// The full task (assignee, reporter, labels, subtasks...). Writes call this
// AFTER their transaction has committed: keeping the big read out of the
// transaction keeps it short (fewer conflicts and retries), and Prisma loads
// these relations with parallel queries, which inside a transaction would all
// queue on its single connection (pg warns about that).
async function loadTaskDetail(id: number) {
  const task = await prisma.task.findUnique({ where: { id }, select: taskDetailFields });
  if (!task) {
    throw notFound('Task not found'); // deleted by someone else a moment ago
  }
  return toTaskDto(task);
}

export async function getTask(user: AuthUser, id: number) {
  await assertTaskPermission(user, id, 'view');
  return loadTaskDetail(id);
}

// Like every write: permission + rules + change in ONE serializable
// transaction, so nothing can change between the checks and the write
// (e.g. the project being archived, or the assignee leaving the project).
export async function createTask(user: AuthUser, projectId: number, input: CreateTaskInput) {
  const { id } = await serializableTransaction(async (tx) => {
    const { status: projectStatus, workspaceId } = await assertProjectPermission(user, projectId, 'task:write', tx);
    assertProjectWritable(projectStatus);

    const parentTaskId = input.parentTaskId ?? null;
    if (parentTaskId) await assertValidParent(tx, projectId, parentTaskId);
    if (input.assigneeId) await assertAssigneeIsMember(tx, projectId, input.assigneeId);
    if (input.labelIds?.length) await assertLabelsInWorkspace(tx, workspaceId, input.labelIds);

    const task = await tx.task.create({
      data: {
        projectId,
        parentTaskId,
        title: input.title,
        description: input.description ?? null,
        status: input.status,
        priority: input.priority,
        assigneeId: input.assigneeId ?? null,
        dueDate: input.dueDate ?? null,
        reporterId: user.id, // whoever creates it is the reporter
        position: await endOfColumn(tx, { projectId, parentTaskId, status: input.status }),
        // nested create of the join-table rows
        labels: { create: (input.labelIds ?? []).map((labelId) => ({ labelId })) },
      },
      select: { id: true },
    });
    await logActivity(tx, {
      actorId: user.id,
      action: 'task.created',
      entityType: 'task',
      entityId: task.id,
      projectId,
      taskId: task.id,
      metadata: { title: input.title, status: input.status, ...(parentTaskId && { parentTaskId }) },
    });
    return task;
  });
  const created = await loadTaskDetail(id);
  // After commit: tell subscribers (notifications, live updates)
  await publish('project.changed', { actorId: user.id, projectId, taskId: id, kind: 'task.created' });
  if (created.assignee) {
    await publish('task.assigned', { actorId: user.id, assigneeId: created.assignee.id, task: { id, title: created.title, projectId } });
  }
  return created;
}

// Field-by-field "from -> to" for the activity log. Names are copied in
// (snapshot) so the entry stays readable after renames or deletions; long
// text (description) is only marked as changed.
async function describeChanges(tx: Tx, id: number, input: UpdateTaskInput) {
  const before = await tx.task.findUniqueOrThrow({
    where: { id },
    select: {
      title: true,
      description: true,
      priority: true,
      status: true,
      dueDate: true,
      assignee: { select: { id: true, name: true } },
      labels: { select: { label: { select: { name: true } } } },
    },
  });
  const changes: Record<string, Prisma.InputJsonValue | null> = {};
  const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

  if (input.title !== undefined && input.title !== before.title) changes.title = { from: before.title, to: input.title };
  if (input.description !== undefined && (input.description ?? null) !== before.description) changes.description = { changed: true };
  if (input.priority !== undefined && input.priority !== before.priority) changes.priority = { from: before.priority, to: input.priority };
  if (input.status !== undefined && input.status !== before.status) changes.status = { from: before.status, to: input.status };
  if (input.dueDate !== undefined && day(input.dueDate) !== day(before.dueDate))
    changes.dueDate = { from: day(before.dueDate), to: day(input.dueDate) };
  if (input.assigneeId !== undefined && (input.assigneeId ?? null) !== (before.assignee?.id ?? null)) {
    const to = input.assigneeId ? await tx.user.findUnique({ where: { id: input.assigneeId }, select: { id: true, name: true } }) : null;
    changes.assignee = { from: before.assignee, to };
  }
  if (input.labelIds !== undefined) {
    const from = before.labels.map((l) => l.label.name).sort();
    const to = (await tx.label.findMany({ where: { id: { in: input.labelIds } }, select: { name: true } })).map((l) => l.name).sort();
    if (from.join() !== to.join()) changes.labels = { from, to };
  }
  return { title: input.title ?? before.title, changes };
}

export async function updateTask(user: AuthUser, id: number, input: UpdateTaskInput) {
  const { projectId, assigneeChanged } = await serializableTransaction(async (tx) => {
    const { task, projectStatus, workspaceId } = await assertTaskPermission(user, id, 'write', tx);
    assertProjectWritable(projectStatus);

    if (input.assigneeId) await assertAssigneeIsMember(tx, task.projectId, input.assigneeId);
    if (input.labelIds?.length) await assertLabelsInWorkspace(tx, workspaceId, input.labelIds);

    const { labelIds, ...fields } = input;
    const data: Prisma.TaskUncheckedUpdateInput = { ...fields };
    // Moved to another column -> goes to the bottom of it.
    // (Exact drag-and-drop ordering comes in Step 10.)
    if (input.status && input.status !== task.status) {
      data.position = await endOfColumn(tx, { projectId: task.projectId, parentTaskId: task.parentTaskId, status: input.status });
    }
    // Replace the label set: delete all links, then create the new ones
    if (labelIds) {
      data.labels = { deleteMany: {}, create: labelIds.map((labelId) => ({ labelId })) };
    }

    const { title, changes } = await describeChanges(tx, id, input);
    await tx.task.update({ where: { id }, data, select: { id: true } });
    if (Object.keys(changes).length > 0) {
      await logActivity(tx, {
        actorId: user.id,
        action: 'task.updated',
        entityType: 'task',
        entityId: id,
        projectId: task.projectId,
        taskId: id,
        metadata: { title, changes },
      });
    }
    return { projectId: task.projectId, assigneeChanged: 'assignee' in changes };
  });
  const updated = await loadTaskDetail(id);
  await publish('project.changed', { actorId: user.id, projectId, taskId: id, kind: 'task.updated' });
  if (assigneeChanged && updated.assignee) {
    await publish('task.assigned', { actorId: user.id, assigneeId: updated.assignee.id, task: { id, title: updated.title, projectId } });
  }
  return updated;
}

// DRAG AND DROP: put the task right after `afterTaskId` (null = top) in the
// column `status` (default: its current column). See task-ordering.ts.
//
// Why "after card X" instead of "at index 3"? The client's view may be a few
// seconds old: if someone added a card meanwhile, "index 3" now means a
// different spot, but "right after X" still means what the user saw.
export async function moveTask(user: AuthUser, id: number, { status, afterTaskId }: MoveTaskInput) {
  // Serializable: if two people drop cards into the SAME gap at the same
  // time, both would compute the same midpoint. Postgres aborts one, and its
  // retry sees the other card and picks a new spot.
  const projectId = await serializableTransaction(async (tx) => {
    const { task, projectStatus } = await assertTaskPermission(user, id, 'write', tx);
    assertProjectWritable(projectStatus);
    if (task.parentTaskId !== null) {
      throw invalidMove('Only top-level tasks can be moved on the board');
    }
    const column = { projectId: task.projectId, parentTaskId: null, status: status ?? task.status };

    let after: { id: number; position: number } | null = null;
    if (afterTaskId !== null) {
      if (afterTaskId === id) {
        throw invalidMove('A task cannot be placed after itself');
      }
      // must be a top-level card in the TARGET column of the SAME project
      after = await tx.task.findFirst({ where: { id: afterTaskId, ...column }, select: { id: true, position: true } });
      if (!after) {
        throw invalidMove('afterTaskId must be a task in the target column');
      }
    }

    let { prev, next } = await findNeighbours(tx, column, id, after);
    let position = positionBetween(prev, next);
    if (position === null) {
      // No room left between the neighbours: renumber the column, then the
      // neighbours are POSITION_GAP apart and the midpoint always fits.
      await rebalanceColumn(tx, column, id);
      if (after) {
        after = await tx.task.findUniqueOrThrow({ where: { id: after.id }, select: { id: true, position: true } });
      }
      ({ prev, next } = await findNeighbours(tx, column, id, after));
      position = positionBetween(prev, next)!;
    }

    await tx.task.update({ where: { id }, data: { status: column.status, position } });
    // History records column changes; pure reordering inside a column is not news
    if (column.status !== task.status) {
      const { title } = await tx.task.findUniqueOrThrow({ where: { id }, select: { title: true } });
      await logActivity(tx, {
        actorId: user.id,
        action: 'task.moved',
        entityType: 'task',
        entityId: id,
        projectId: task.projectId,
        taskId: id,
        metadata: { title, from: task.status, to: column.status },
      });
    }
    return task.projectId;
  });
  // Published even for a pure reorder inside a column: other boards must show the new order
  await publish('project.changed', { actorId: user.id, projectId, taskId: id, kind: 'task.moved' });
  return loadTaskDetail(id);
}

function invalidMove(message: string) {
  return new AppError(400, 'INVALID_MOVE', message);
}

// Deleting a task also deletes its subtasks and comments
// (onDelete: Cascade in the schema).
export async function deleteTask(user: AuthUser, id: number) {
  const { projectId, storageKeys } = await serializableTransaction(async (tx) => {
    const { task, projectStatus } = await assertTaskPermission(user, id, 'delete', tx);
    assertProjectWritable(projectStatus);
    const { title } = await tx.task.findUniqueOrThrow({ where: { id }, select: { title: true } });
    // Files of the task AND its subtasks: their rows disappear with the cascade
    const files = await tx.attachment.findMany({ where: { task: { OR: [{ id }, { parentTaskId: id }] } }, select: { storageKey: true } });
    await tx.task.delete({ where: { id } });
    // task_id has no foreign key, so this entry survives the deletion
    await logActivity(tx, {
      actorId: user.id,
      action: 'task.deleted',
      entityType: 'task',
      entityId: id,
      projectId: task.projectId,
      taskId: id,
      metadata: { title },
    });
    return { projectId: task.projectId, storageKeys: files.map((f) => f.storageKey) };
  });
  // After commit, delete the files right away (privacy: a deleted task's
  // files shouldn't wait for the nightly cleanup; it only catches leftovers)
  await Promise.all(storageKeys.map((key) => removeFile(storedPath(key))));
  await publish('project.changed', { actorId: user.id, projectId, taskId: id, kind: 'task.deleted' });
}

// Labels a task in this project can use (they belong to the workspace)
export async function listProjectLabels(user: AuthUser, projectId: number) {
  const { workspaceId } = await assertProjectPermission(user, projectId, 'project:view');
  return prisma.label.findMany({ where: { workspaceId }, select: labelFields, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
}

// WARNING (not an error): the assignee has approved leave between today and
// the task's due date. The task is still saved; the response carries the
// warning so the UI can tell the person who assigned it.
export async function assignmentWarnings(task: { assignee: { id: number; name: string } | null; dueDate: Date | null }) {
  const today = startOfTodayUtc();
  if (!task.assignee || !task.dueDate || task.dueDate < today) return [];
  const leave = await approvedLeaveBetween(task.assignee.id, today, task.dueDate);
  if (leave.length === 0) return [];
  return [
    {
      code: 'ASSIGNEE_ON_LEAVE',
      message: `${task.assignee.name} is on leave before this task is due`,
      leave, // [{ startDate, endDate }]
    },
  ];
}
