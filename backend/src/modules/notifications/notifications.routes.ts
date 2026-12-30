import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import { idParamsSchema, paginationFields } from '../../lib/schemas';
import { authenticate } from '../../middleware/authenticate';
import { parseOrThrow } from '../../middleware/validate';
import { listNotifications, markAllRead, markRead } from './notifications.service';

export const listQuery = z.object({
  unreadOnly: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  ...paginationFields,
});

// /api/v1/notifications: always the CURRENT user's own notifications
export function createNotificationsRouter() {
  const router = Router();
  router.use(authenticate);

  router.get('/', async (req: Request, res: Response) => {
    res.json(await listNotifications(req.user!, parseOrThrow(listQuery, req.query)));
  });
  // Actions that change state are POSTs to a "verb" sub-path
  router.post('/read-all', async (req: Request, res: Response) => {
    res.json(await markAllRead(req.user!));
  });
  router.post('/:id/read', async (req: Request, res: Response) => {
    const { id } = parseOrThrow(idParamsSchema, req.params);
    await markRead(req.user!, id);
    res.status(204).end();
  });

  return router;
}
