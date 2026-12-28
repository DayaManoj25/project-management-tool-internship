import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { requireRole } from '../../middleware/require-role';
import { validateBody } from '../../middleware/validate';
import * as controller from './workspaces.controller';
import { workspaceBodySchema } from './workspaces.schemas';

export function createWorkspacesRouter() {
  const router = Router();
  router.use(authenticate);

  router.get('/', controller.list);
  // Only admins and managers may create workspaces (a GLOBAL role rule)
  router.post('/', requireRole('ADMIN', 'MANAGER'), validateBody(workspaceBodySchema), controller.create);
  router.get('/:id', controller.getById);
  // Owner-or-admin is a RELATIONSHIP rule, so it's checked in the service (needs the database)
  router.patch('/:id', validateBody(workspaceBodySchema), controller.rename);

  return router;
}
