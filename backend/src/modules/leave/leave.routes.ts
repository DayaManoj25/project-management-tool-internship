import { Router, type Request, type Response } from 'express';
import { idParamsSchema } from '../../lib/schemas';
import { authenticate } from '../../middleware/authenticate';
import { parseOrThrow, validateBody } from '../../middleware/validate';
import { applyLeaveSchema, balancesQuerySchema, decisionSchema, listLeaveQuerySchema } from './leave.schemas';
import * as leave from './leave.service';

// Three small resources under /api/v1: /leave-types, /leave-requests, /leave-balances.
// authenticate is added PER ROUTE (not router.use): this router is mounted at
// /api/v1, and a router-wide authenticate would answer 401 for every unknown
// /api/v1/... URL instead of 404.
export function createLeaveRouter() {
  const router = Router();

  router.get('/leave-types', authenticate, async (_req: Request, res: Response) => {
    res.json({ leaveTypes: await leave.listLeaveTypes() });
  });

  router.get('/leave-requests', authenticate, async (req: Request, res: Response) => {
    res.json(await leave.listLeaveRequests(req.user!, parseOrThrow(listLeaveQuerySchema, req.query)));
  });

  router.post('/leave-requests', authenticate, validateBody(applyLeaveSchema), async (req: Request, res: Response) => {
    res.status(201).json({ request: await leave.applyForLeave(req.user!, req.body) });
  });

  router.get('/leave-requests/:id', authenticate, async (req: Request, res: Response) => {
    const { id } = parseOrThrow(idParamsSchema, req.params);
    res.json({ request: await leave.getLeaveRequest(req.user!, id) });
  });

  // Actions on a request: POST to a "verb" sub-path, as in the spec
  // (/leave-requests/:id/approve). They change state with rules, not just fields.
  for (const [path, decision] of [
    ['approve', 'APPROVED'],
    ['reject', 'REJECTED'],
  ] as const) {
    router.post(`/leave-requests/:id/${path}`, authenticate, validateBody(decisionSchema), async (req: Request, res: Response) => {
      const { id } = parseOrThrow(idParamsSchema, req.params);
      res.json({ request: await leave.decideLeave(req.user!, id, decision, req.body.note ?? null) });
    });
  }

  router.post('/leave-requests/:id/cancel', authenticate, async (req: Request, res: Response) => {
    const { id } = parseOrThrow(idParamsSchema, req.params);
    res.json({ request: await leave.cancelLeave(req.user!, id) });
  });

  router.get('/leave-balances', authenticate, async (req: Request, res: Response) => {
    res.json({ balances: await leave.getBalances(req.user!, parseOrThrow(balancesQuerySchema, req.query)) });
  });

  return router;
}
