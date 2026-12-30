import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { idParamsSchema, paginationFields } from '../../lib/schemas';
import { authenticate } from '../../middleware/authenticate';
import { parseOrThrow } from '../../middleware/validate';
import { assertProjectPermission } from '../projects/project.permissions';
import { assertTaskPermission } from '../tasks/task.permissions';
import { myActivity, projectActivity, taskActivity } from './activity.service';

export const pageQuery = z.object(paginationFields);

// Activity feeds (newest first, paginated). Mounted at /api/v1; authenticate
// is added per route so unknown /api/v1/... URLs still answer 404, not 401.
// Reading a feed needs the same right as reading what it describes:
// non-members get 404 (the project/task "doesn't exist" for them).
export function createActivityRouter() {
  const router = Router();

  router.get('/activity', authenticate, async (req: Request, res: Response) => {
    const { page, pageSize } = parseOrThrow(pageQuery, req.query);
    res.json(await myActivity(req.user!, page, pageSize));
  });

  router.get('/projects/:id/activity', authenticate, async (req: Request, res: Response) => {
    const { id } = parseOrThrow(idParamsSchema, req.params);
    const { page, pageSize } = parseOrThrow(pageQuery, req.query);
    await assertProjectPermission(req.user!, id, 'project:view');
    res.json(await projectActivity(id, page, pageSize));
  });

  router.get('/tasks/:id/activity', authenticate, async (req: Request, res: Response) => {
    const { id } = parseOrThrow(idParamsSchema, req.params);
    const { page, pageSize } = parseOrThrow(pageQuery, req.query);
    await assertTaskPermission(req.user!, id, 'view');
    res.json(await taskActivity(id, page, pageSize));
  });

  return router;
}
