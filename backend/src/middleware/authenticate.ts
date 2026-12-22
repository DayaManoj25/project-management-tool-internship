import type { RequestHandler } from 'express';
import { unauthorized } from '../lib/errors';
import { verifyAccessToken } from '../modules/auth/tokens';

// Protects a route: the request must carry a valid access token.
//   Authorization: Bearer eyJhbGciOi...
// On success it sets req.user = { id, role } for the route handler.
export const authenticate: RequestHandler = (req, _res, next) => {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    throw unauthorized('Missing access token');
  }

  try {
    const payload = verifyAccessToken(header.slice('Bearer '.length));
    req.user = { id: payload.sub, role: payload.role };
  } catch {
    // Expired, tampered with, or signed with a different secret.
    // The frontend reacts to this code by calling /auth/refresh.
    throw unauthorized('Invalid or expired access token', 'INVALID_ACCESS_TOKEN');
  }

  next();
};
