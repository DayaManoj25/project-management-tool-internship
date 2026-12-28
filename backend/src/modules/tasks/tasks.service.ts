import { prisma } from '../../db/prisma';
import { serializableTransaction } from '../../db/transaction';
import type { Prisma, TaskStatus } from '../../generated/prisma/client';
import { AppError, notFound } from '../../lib/errors';
import type { AuthUser } from '../../middleware/authenticate';
import { assertProjectPermission, assertProjectWritable } from '../projects/project.permissions';
import { labelFields, taskDetailFields, taskListFields, toTaskDto } from './task.fields';
import { assertTaskPermission } from './task.permissions';
import type { CreateTaskInput, ListTasksQuery, UpdateTaskInput } from './tasks.schemas';

type Tx = Prisma.TransactionClient;

// Gap between card positions. A new card goes 1000 below the last one, which
// leaves room to drop cards IN BETWEEN later (Step 10, drag and drop).
const POSITION_GAP = 1000;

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

// Position for a card added at the BOTTOM of a column
// (same project + same status + same parent = the same list of cards).
async function endOfColumn(tx: Tx, projectId: number, status: TaskStatus, parentTaskId: number | null) {
  const { _max } = await tx.task.aggregate({ where: { projectId, status, parentTaskId }, _max: { position: true } });
  return (_max.position ?? 0) + POSITION_GAP;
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
        position: await endOfColumn(tx, projectId, input.status, parentTaskId),
        // nested create of the join-table rows
        labels: { create: (input.labelIds ?? []).map((labelId) => ({ labelId })) },
      },
      select: { id: true },
    });
    return task;
  });
  return loadTaskDetail(id);
}

export async function updateTask(user: AuthUser, id: number, input: UpdateTaskInput) {
  await serializableTransaction(async (tx) => {
    const { task, projectStatus, workspaceId } = await assertTaskPermission(user, id, 'write', tx);
    assertProjectWritable(projectStatus);

    if (input.assigneeId) await assertAssigneeIsMember(tx, task.projectId, input.assigneeId);
    if (input.labelIds?.length) await assertLabelsInWorkspace(tx, workspaceId, input.labelIds);

    const { labelIds, ...fields } = input;
    const data: Prisma.TaskUncheckedUpdateInput = { ...fields };
    // Moved to another column -> goes to the bottom of it.
    // (Exact drag-and-drop ordering comes in Step 10.)
    if (input.status && input.status !== task.status) {
      data.position = await endOfColumn(tx, task.projectId, input.status, task.parentTaskId);
    }
    // Replace the label set: delete all links, then create the new ones
    if (labelIds) {
      data.labels = { deleteMany: {}, create: labelIds.map((labelId) => ({ labelId })) };
    }

    await tx.task.update({ where: { id }, data, select: { id: true } });
  });
  return loadTaskDetail(id);
}

// Deleting a task also deletes its subtasks and comments
// (onDelete: Cascade in the schema).
export function deleteTask(user: AuthUser, id: number) {
  return serializableTransaction(async (tx) => {
    const { projectStatus } = await assertTaskPermission(user, id, 'delete', tx);
    assertProjectWritable(projectStatus);
    await tx.task.delete({ where: { id } });
  });
}

// Labels a task in this project can use (they belong to the workspace)
export async function listProjectLabels(user: AuthUser, projectId: number) {
  const { workspaceId } = await assertProjectPermission(user, projectId, 'project:view');
  return prisma.label.findMany({ where: { workspaceId }, select: labelFields, orderBy: [{ name: 'asc' }, { id: 'asc' }] });
}
