import type { Request, Response } from 'express';
import { idParamsSchema } from '../../lib/schemas';
import { parseOrThrow } from '../../middleware/validate';
import * as workspacesService from './workspaces.service';

// CONTROLLER: HTTP in -> service call -> HTTP out. No business rules here.

export async function list(req: Request, res: Response) {
  res.json({ workspaces: await workspacesService.listWorkspaces(req.user!) });
}

export async function getById(req: Request, res: Response) {
  const { id } = parseOrThrow(idParamsSchema, req.params);
  res.json({ workspace: await workspacesService.getWorkspace(req.user!, id) });
}

export async function create(req: Request, res: Response) {
  const workspace = await workspacesService.createWorkspace(req.user!, req.body.name);
  res.status(201).json({ workspace }); // 201 Created
}

export async function rename(req: Request, res: Response) {
  const { id } = parseOrThrow(idParamsSchema, req.params);
  res.json({ workspace: await workspacesService.renameWorkspace(req.user!, id, req.body.name) });
}
