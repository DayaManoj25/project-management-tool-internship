import type { RequestHandler } from 'express';
import { prisma } from '../db/prisma';
import type { Role } from '../generated/prisma/client';
import { unauthorized } from '../lib/errors';
import { verifyAccessToken } from '../modules/auth/tokens';

// Who is making the request (set by `authenticate`, read by everything after it)
export interface AuthUser {
  id: number;
  role: Role;
}

// Protects a route: the request must carry a valid access token.
//   Authorization: Bearer eyJhbGciOi...
// On success it sets req.user = { id, role } for the route handler.
//
// AUTHENTICATION (this file) = "WHO are you?"  -> failure is 401
// AUTHORIZATION (require-role, project permissions) = "are you ALLOWED?" -> 403
export const authenticate: RequestHandler = async (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    throw unauthorized('Missing access token');
  }

  let userId: number;
  try {
    userId = verifyAccessToken(header.slice('Bearer '.length)).sub;
  } catch {
    // Expired, tampered with, or signed with a different secret.
    // The frontend reacts to this code by calling /auth/refresh.
    throw unauthorized('Invalid or expired access token', 'INVALID_ACCESS_TOKEN');
  }

  // The token proves WHO the user is. Their ROLE is read fresh from the
  // database instead of trusting the copy inside the token: a token lives up
  // to 15 minutes, and a demoted admin must lose admin rights immediately,
  // not up to 15 minutes later. Cost: one primary-key lookup (~1 ms).
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, role: true },
  });
  if (!user) {
    throw unauthorized('User no longer exists');
  }

  req.user = user;
  next();
};
