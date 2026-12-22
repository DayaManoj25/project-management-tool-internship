import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { authenticate } from '../../middleware/authenticate';
import { validateBody } from '../../middleware/validate';
import * as controller from './auth.controller';
import { loginSchema, registerSchema } from './auth.schemas';

// ROUTES layer: maps URL + method -> middleware chain -> controller.
// Read each line left to right: "POST /login: rate-limit, validate, then login".
export function createAuthRouter(options: { rateLimitMax: number }) {
  const router = Router();

  // Rate limiting: at most N attempts per IP address per 15 minutes on the
  // endpoints attackers hammer (password guessing / "brute force", mass
  // account creation). Extra requests get 429 Too Many Requests.
  const authLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: options.rateLimitMax,
    standardHeaders: 'draft-8', // tells clients their remaining quota via RateLimit headers
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: { code: 'TOO_MANY_REQUESTS', message: 'Too many attempts, please try again later' },
      });
    },
  });

  router.post('/register', authLimiter, validateBody(registerSchema), controller.register);
  router.post('/login', authLimiter, validateBody(loginSchema), controller.login);
  router.post('/refresh', controller.refresh);
  router.post('/logout', controller.logout);
  router.get('/me', authenticate, controller.me);

  return router;
}
