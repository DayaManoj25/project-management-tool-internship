import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { validateBody } from '../../middleware/validate';
import * as tasksController from '../tasks/tasks.controller';
import { createTaskSchema } from '../tasks/tasks.schemas';
import * as controller from './projects.controller';
import { addMemberSchema, createProjectSchema, updateMemberSchema, updateProjectSchema } from './projects.schemas';

// Who may do what is decided per project (owner / member / admin), which needs
// the database, so those checks live in the services (project.permissions.ts),
// not in route middleware like requireRole.
export function createProjectsRouter() {
  const router = Router();
  router.use(authenticate);

  router.get('/', controller.list);
  router.post('/', validateBody(createProjectSchema), controller.create);
  router.get('/:id', controller.getById);
  router.patch('/:id', validateBody(updateProjectSchema), controller.update);

  // Members are a NESTED resource: they only exist inside a project
  router.post('/:id/members', validateBody(addMemberSchema), controller.addMember);
  router.patch('/:id/members/:userId', validateBody(updateMemberSchema), controller.updateMember);
  router.delete('/:id/members/:userId', controller.removeMember);

  // Tasks are listed and created INSIDE a project (the board)
  router.get('/:id/tasks', tasksController.listForProject);
  router.post('/:id/tasks', validateBody(createTaskSchema), tasksController.createInProject);
  router.get('/:id/labels', tasksController.listProjectLabels);

  return router;
}
