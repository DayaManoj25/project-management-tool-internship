import type { RequestHandler } from 'express';
import type { Role } from '../generated/prisma/client';
import { forbidden, unauthorized } from '../lib/errors';

// ROLE-BASED ACCESS CONTROL (RBAC) for GLOBAL roles.
// Usage (always AFTER authenticate):
//   router.patch('/:id/role', authenticate, requireRole('ADMIN'), handler)
//   router.post('/', authenticate, requireRole('ADMIN', 'MANAGER'), handler)
export function requireRole(...allowed: Role[]): RequestHandler {
  return (req, _res, next) => {
    // "Fail closed": if someone forgets `authenticate` before this guard,
    // deny instead of letting the request through.
    if (!req.user) {
      throw unauthorized();
    }
    // Logged in, but not allowed -> 403 Forbidden (not 401: we know who you are)
    if (!allowed.includes(req.user.role)) {
      throw forbidden();
    }
    next();
  };
}
