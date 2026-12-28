import type { Request, Response } from 'express';
import { idParamsSchema } from '../../lib/schemas';
import { parseOrThrow } from '../../middleware/validate';
import { getOrgChart } from './org-chart.service';
import { getTeamBoard } from './team-board.service';
import { teamMemberParamsSchema } from './teams.schemas';
import * as teamsService from './teams.service';

// CONTROLLER: HTTP in -> service call -> HTTP out. No business rules here.

export async function list(_req: Request, res: Response) {
  res.json({ teams: await teamsService.listTeams() });
}

export async function getById(req: Request, res: Response) {
  const { id } = parseOrThrow(idParamsSchema, req.params);
  res.json({ team: await teamsService.getTeam(id) });
}

export async function board(req: Request, res: Response) {
  const { id } = parseOrThrow(idParamsSchema, req.params);
  res.json({ board: await getTeamBoard(id) });
}

export async function create(req: Request, res: Response) {
  res.status(201).json({ team: await teamsService.createTeam(req.body) });
}

export async function update(req: Request, res: Response) {
  const { id } = parseOrThrow(idParamsSchema, req.params);
  res.json({ team: await teamsService.updateTeam(id, req.body) });
}

export async function remove(req: Request, res: Response) {
  const { id } = parseOrThrow(idParamsSchema, req.params);
  await teamsService.deleteTeam(id);
  res.status(204).end();
}

export async function addMember(req: Request, res: Response) {
  const { id } = parseOrThrow(idParamsSchema, req.params);
  res.status(201).json({ member: await teamsService.addMember(id, req.body) });
}

export async function updateMember(req: Request, res: Response) {
  const { id, userId } = parseOrThrow(teamMemberParamsSchema, req.params);
  res.json({ member: await teamsService.updateMember(id, userId, req.body) });
}

export async function removeMember(req: Request, res: Response) {
  const { id, userId } = parseOrThrow(teamMemberParamsSchema, req.params);
  await teamsService.removeMember(id, userId);
  res.status(204).end();
}

export async function orgChart(_req: Request, res: Response) {
  res.json(await getOrgChart());
}
