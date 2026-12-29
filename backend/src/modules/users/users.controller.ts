import type { Request, Response } from 'express';
import { parseOrThrow } from '../../middleware/validate';
import { availabilityQuerySchema, listUsersQuerySchema, userIdParamsSchema } from './users.schemas';
import * as usersService from './users.service';

// CONTROLLER: HTTP in -> service call -> HTTP out. No business rules here.

export async function list(req: Request, res: Response) {
  const query = parseOrThrow(listUsersQuerySchema, req.query);
  res.json(await usersService.listUsers(query));
}

export async function getById(req: Request, res: Response) {
  const { id } = parseOrThrow(userIdParamsSchema, req.params);
  res.json({ user: await usersService.getUser(id) });
}

export async function tasks(req: Request, res: Response) {
  const { id } = parseOrThrow(userIdParamsSchema, req.params);
  res.json({ tasks: await usersService.getUserTasks(req.user!, id) });
}

export async function availability(req: Request, res: Response) {
  const { id } = parseOrThrow(userIdParamsSchema, req.params);
  res.json(await usersService.getAvailability(id, parseOrThrow(availabilityQuerySchema, req.query)));
}

export async function updateRole(req: Request, res: Response) {
  const { id } = parseOrThrow(userIdParamsSchema, req.params);
  const user = await usersService.updateUserRole(req.user!, id, req.body.role);
  res.json({ user });
}
