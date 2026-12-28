import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { validateBody } from '../../middleware/validate';
import * as controller from './tasks.controller';
import { commentBodySchema, updateTaskSchema } from './tasks.schemas';

// /api/v1/tasks/...  A task is addressed by its own id once it exists
// (shorter URLs than /projects/5/tasks/42; the service looks up the project).
// Listing and creating happen under the project: see projects.routes.ts.
export function createTasksRouter() {
  const router = Router();
  router.use(authenticate);

  router.get('/:id', controller.getById);
  router.patch('/:id', validateBody(updateTaskSchema), controller.update);
  router.delete('/:id', controller.remove);

  router.get('/:id/comments', controller.listComments);
  router.post('/:id/comments', validateBody(commentBodySchema), controller.addComment);
  router.patch('/:id/comments/:commentId', validateBody(commentBodySchema), controller.editComment);
  router.delete('/:id/comments/:commentId', controller.deleteComment);

  return router;
}
