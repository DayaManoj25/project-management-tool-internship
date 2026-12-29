import type { Request, Response } from 'express';
import { idParamsSchema } from '../../lib/schemas';
import { parseOrThrow } from '../../middleware/validate';
import * as commentsService from './comments.service';
import { commentParamsSchema, listTasksQuerySchema } from './tasks.schemas';
import * as tasksService from './tasks.service';

// CONTROLLER: HTTP in -> service call -> HTTP out. No business rules here.

// --- under /projects/:id ---

export async function listForProject(req: Request, res: Response) {
  const { id } = parseOrThrow(idParamsSchema, req.params);
  const query = parseOrThrow(listTasksQuerySchema, req.query);
  res.json({ tasks: await tasksService.listTasks(req.user!, id, query) });
}

export async function createInProject(req: Request, res: Response) {
  const { id } = parseOrThrow(idParamsSchema, req.params);
  const task = await tasksService.createTask(req.user!, id, req.body);
  res.status(201).json({ task, warnings: await tasksService.assignmentWarnings(task) });
}

export async function listProjectLabels(req: Request, res: Response) {
  const { id } = parseOrThrow(idParamsSchema, req.params);
  res.json({ labels: await tasksService.listProjectLabels(req.user!, id) });
}

// --- under /tasks/:id ---

export async function getById(req: Request, res: Response) {
  const { id } = parseOrThrow(idParamsSchema, req.params);
  res.json({ task: await tasksService.getTask(req.user!, id) });
}

export async function update(req: Request, res: Response) {
  const { id } = parseOrThrow(idParamsSchema, req.params);
  const task = await tasksService.updateTask(req.user!, id, req.body);
  // Only warn when the assignment or the deadline was part of this change
  const touchesAssignment = req.body.assigneeId !== undefined || req.body.dueDate !== undefined;
  res.json({ task, warnings: touchesAssignment ? await tasksService.assignmentWarnings(task) : [] });
}

export async function move(req: Request, res: Response) {
  const { id } = parseOrThrow(idParamsSchema, req.params);
  res.json({ task: await tasksService.moveTask(req.user!, id, req.body) });
}

export async function remove(req: Request, res: Response) {
  const { id } = parseOrThrow(idParamsSchema, req.params);
  await tasksService.deleteTask(req.user!, id);
  res.status(204).end();
}

export async function listComments(req: Request, res: Response) {
  const { id } = parseOrThrow(idParamsSchema, req.params);
  res.json({ comments: await commentsService.listComments(req.user!, id) });
}

export async function addComment(req: Request, res: Response) {
  const { id } = parseOrThrow(idParamsSchema, req.params);
  res.status(201).json({ comment: await commentsService.addComment(req.user!, id, req.body.body) });
}

export async function editComment(req: Request, res: Response) {
  const { id, commentId } = parseOrThrow(commentParamsSchema, req.params);
  res.json({ comment: await commentsService.editComment(req.user!, id, commentId, req.body.body) });
}

export async function deleteComment(req: Request, res: Response) {
  const { id, commentId } = parseOrThrow(commentParamsSchema, req.params);
  await commentsService.deleteComment(req.user!, id, commentId);
  res.status(204).end();
}
