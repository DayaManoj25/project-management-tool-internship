import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { requireRole } from '../../middleware/require-role';
import { validateBody } from '../../middleware/validate';
import * as controller from './users.controller';
import { updateRoleSchema } from './users.schemas';

export function createUsersRouter() {
  const router = Router();

  // Every /users route needs a logged-in user
  router.use(authenticate);

  router.get('/', controller.list);
  router.get('/:id', controller.getById);
  router.get('/:id/tasks', controller.tasks); // filtered by the viewer's projects
  router.get('/:id/availability', controller.availability); // approved leave dates only
  // Read left to right: "logged in -> must be ADMIN -> valid body -> update"
  router.patch('/:id/role', requireRole('ADMIN'), validateBody(updateRoleSchema), controller.updateRole);

  return router;
}
