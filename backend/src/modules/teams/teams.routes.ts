import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { requireRole } from '../../middleware/require-role';
import { validateBody } from '../../middleware/validate';
import * as controller from './teams.controller';
import { addTeamMemberSchema, createTeamSchema, updateTeamMemberSchema, updateTeamSchema } from './teams.schemas';

// /api/v1/teams: everyone can READ the directory; only admins change it.
// (requireRole runs BEFORE validation: a member gets 403, not a hint about the body.)
export function createTeamsRouter() {
  const router = Router();
  router.use(authenticate);
  const adminOnly = requireRole('ADMIN');

  router.get('/', controller.list);
  router.post('/', adminOnly, validateBody(createTeamSchema), controller.create);
  router.get('/:id', controller.getById);
  router.get('/:id/board', controller.board); // members + workload counts
  router.patch('/:id', adminOnly, validateBody(updateTeamSchema), controller.update);
  router.delete('/:id', adminOnly, controller.remove);

  router.post('/:id/members', adminOnly, validateBody(addTeamMemberSchema), controller.addMember);
  router.patch('/:id/members/:userId', adminOnly, validateBody(updateTeamMemberSchema), controller.updateMember);
  router.delete('/:id/members/:userId', adminOnly, controller.removeMember);

  return router;
}

// /api/v1/org-chart: the whole reporting tree
export function createOrgChartRouter() {
  const router = Router();
  router.use(authenticate);
  router.get('/', controller.orgChart);
  return router;
}
