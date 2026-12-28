import { Router } from 'express';
import { authenticate } from '../../middleware/authenticate';
import { getDashboard } from './dashboard.service';

// GET /api/v1/dashboard: one call for the whole home page.
// (A single small handler, so no separate controller file.)
export function createDashboardRouter() {
  const router = Router();
  router.use(authenticate);
  router.get('/', async (req, res) => {
    res.json(await getDashboard(req.user!));
  });
  return router;
}
