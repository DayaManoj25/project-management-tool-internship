import type { Prisma } from '../../generated/prisma/client';

// The `select` shapes for task responses, defined once so every endpoint
// returns the same fields (and never a whole user row with its password hash).

// A person shown on a task card: assignee, reporter, comment author
export const userSummaryFields = { id: true, name: true, avatarUrl: true } satisfies Prisma.UserSelect;

export const labelFields = { id: true, name: true, color: true } satisfies Prisma.LabelSelect;

// task_labels is a JOIN TABLE (many-to-many: a task has many labels, a label
// is on many tasks). We select through it and flatten it in toTaskDto().
const taskLabels = { select: { label: { select: labelFields } } } as const;

// A card on the kanban board (GET /projects/:id/tasks)
export const taskListFields = {
  id: true,
  title: true,
  description: true, // shown as a 2-3 line preview on the card
  status: true,
  priority: true,
  position: true,
  dueDate: true,
  parentTaskId: true,
  createdAt: true,
  updatedAt: true,
  assignee: { select: userSummaryFields },
  labels: taskLabels,
  // counted by the database in the same query (no N+1)
  _count: { select: { subtasks: true, comments: true, attachments: true } },
} satisfies Prisma.TaskSelect;

// The full task (GET /tasks/:id, create, update)
export const taskDetailFields = {
  ...taskListFields,
  projectId: true,
  reporter: { select: userSummaryFields },
  parent: { select: { id: true, title: true } },
  subtasks: {
    select: { id: true, title: true, status: true, priority: true, position: true, assignee: { select: userSummaryFields } },
    orderBy: [{ position: 'asc' }, { id: 'asc' }],
  },
} satisfies Prisma.TaskSelect;

export const commentFields = {
  id: true,
  taskId: true,
  body: true,
  createdAt: true,
  user: { select: userSummaryFields },
} satisfies Prisma.CommentSelect;

// { labels: [{ label: {...} }] }  ->  { labels: [{...}] }
export function toTaskDto<T extends { labels: { label: unknown }[] }>(task: T) {
  return { ...task, labels: task.labels.map((l) => l.label) as T['labels'][number]['label'][] };
}
