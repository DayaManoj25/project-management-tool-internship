import { z } from 'zod';
import { TaskPriority, TaskStatus } from '../../generated/prisma/client';
import { dbId } from '../../lib/schemas';

const title = z.string().trim().min(1).max(200);
// An empty description is stored as null ("no description"), not as ""
const description = z
  .string()
  .trim()
  .max(10_000)
  .transform((v) => v || null);
// Calendar date only ("2027-01-31"): the column is a DATE, a due date has no time
const dueDate = z.iso.date().transform((v) => new Date(`${v}T00:00:00.000Z`));
// Duplicates removed: [3, 3, 5] -> [3, 5]
const labelIds = z
  .array(dbId)
  .max(20)
  .transform((ids) => [...new Set(ids)]);

// GET /projects/:id/tasks?status=TODO&priority=HIGH&assigneeId=4&labelId=2&search=login
export const listTasksQuerySchema = z.object({
  status: z.enum(TaskStatus).optional(),
  priority: z.enum(TaskPriority).optional(),
  assigneeId: dbId.optional(),
  labelId: dbId.optional(),
  search: z.string().trim().min(1).max(100).optional(),
});

// POST /projects/:id/tasks   (parentTaskId set = create a SUBTASK)
export const createTaskSchema = z.object({
  title,
  description: description.optional(),
  status: z.enum(TaskStatus).default('TODO'),
  priority: z.enum(TaskPriority).default('MEDIUM'),
  assigneeId: dbId.nullable().optional(),
  dueDate: dueDate.nullable().optional(),
  labelIds: labelIds.optional(),
  parentTaskId: dbId.optional(),
});

// PATCH /tasks/:id   any subset; null clears assignee / description / due date;
// labelIds REPLACES the task's labels ([] removes all).
export const updateTaskSchema = z
  .object({
    title: title.optional(),
    description: description.nullable().optional(),
    status: z.enum(TaskStatus).optional(),
    priority: z.enum(TaskPriority).optional(),
    assigneeId: dbId.nullable().optional(),
    dueDate: dueDate.nullable().optional(),
    labelIds: labelIds.optional(),
  })
  .refine((body) => Object.values(body).some((v) => v !== undefined), {
    message: 'Send at least one field to change',
  });

// PATCH /tasks/:id/position   (drag and drop)
// body: { "status": "IN_PROGRESS", "afterTaskId": 12 }  -> right after card 12
//       { "afterTaskId": null }                         -> top of its current column
// afterTaskId is REQUIRED (null is an explicit "top"), so a forgotten field
// can't silently move the card.
export const moveTaskSchema = z.object({
  status: z.enum(TaskStatus).optional(),
  afterTaskId: dbId.nullable(),
});

// /tasks/:id/comments/:commentId
export const commentParamsSchema = z.object({ id: dbId, commentId: dbId });

// POST /tasks/:id/comments and PATCH .../comments/:commentId
export const commentBodySchema = z.object({
  body: z.string().trim().min(1).max(5000),
});

export type ListTasksQuery = z.infer<typeof listTasksQuerySchema>;
export type CreateTaskInput = z.infer<typeof createTaskSchema>;
export type UpdateTaskInput = z.infer<typeof updateTaskSchema>;
export type MoveTaskInput = z.infer<typeof moveTaskSchema>;
