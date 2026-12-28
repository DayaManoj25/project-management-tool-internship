import type { Request, Response } from 'express';
import { idParamsSchema } from '../../lib/schemas';
import { parseOrThrow } from '../../middleware/validate';
import * as membersService from './project-members.service';
import { listProjectsQuerySchema, memberParamsSchema } from './projects.schemas';
import * as projectsService from './projects.service';

// CONTROLLER: HTTP in -> service call -> HTTP out. No business rules here.

export async function list(req: Request, res: Response) {
  const query = parseOrThrow(listProjectsQuerySchema, req.query);
  res.json(await projectsService.listProjects(req.user!, query));
}

export async function getById(req: Request, res: Response) {
  const { id } = parseOrThrow(idParamsSchema, req.params);
  res.json({ project: await projectsService.getProject(req.user!, id) });
}

export async function create(req: Request, res: Response) {
  res.status(201).json({ project: await projectsService.createProject(req.user!, req.body) });
}

export async function update(req: Request, res: Response) {
  const { id } = parseOrThrow(idParamsSchema, req.params);
  res.json({ project: await projectsService.updateProject(req.user!, id, req.body) });
}

export async function addMember(req: Request, res: Response) {
  const { id } = parseOrThrow(idParamsSchema, req.params);
  res.status(201).json({ member: await membersService.addMember(req.user!, id, req.body) });
}

export async function updateMember(req: Request, res: Response) {
  const { id, userId } = parseOrThrow(memberParamsSchema, req.params);
  res.json({ member: await membersService.updateMemberRole(req.user!, id, userId, req.body.projectRole) });
}

export async function removeMember(req: Request, res: Response) {
  const { id, userId } = parseOrThrow(memberParamsSchema, req.params);
  await membersService.removeMember(req.user!, id, userId);
  res.status(204).end(); // 204 No Content: done, nothing to send back
}
