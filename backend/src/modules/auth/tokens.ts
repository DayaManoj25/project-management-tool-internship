import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { env } from '../../config/env';
import type { Role } from '../../generated/prisma/client';

// =====================================================================
// TWO kinds of tokens:
//
// ACCESS TOKEN (JWT, 15 min)
//   - Sent on every API call:  Authorization: Bearer <token>
//   - STATELESS: the server checks the signature, no database lookup needed.
//   - Can't be revoked before it expires -> keep it short-lived.
//   - Frontend keeps it in memory only (not localStorage: XSS could read that).
//
// REFRESH TOKEN (random string, 7 days)
//   - Only used to get a new access token (POST /auth/refresh).
//   - Stored in an httpOnly cookie: JavaScript can't read it -> safe from XSS.
//   - STATEFUL: stored (hashed) in the database, so logout can revoke it.
// =====================================================================

export interface AccessTokenPayload {
  sub: number; // "subject" = the user id (standard JWT claim name)
  role: Role;
}

export function signAccessToken(payload: AccessTokenPayload): string {
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    algorithm: 'HS256', // HMAC-SHA256: one shared secret signs and verifies
    expiresIn: env.JWT_ACCESS_EXPIRES_IN as jwt.SignOptions['expiresIn'],
  });
}

export function verifyAccessToken(token: string): AccessTokenPayload & { exp: number } {
  // Throws if the signature is wrong (tampered/forged) or the token expired.
  // Pinning `algorithms` blocks "alg confusion" attacks (e.g. alg: "none").
  const decoded = jwt.verify(token, env.JWT_ACCESS_SECRET, { algorithms: ['HS256'] });
  if (typeof decoded === 'string' || typeof decoded.sub !== 'number' || typeof decoded.exp !== 'number') {
    throw new Error('Invalid token payload');
  }
  // exp = expiry time in SECONDS since 1970 (live updates hang up at that moment)
  return { sub: decoded.sub, role: decoded.role as Role, exp: decoded.exp };
}

// Refresh token = 32 random bytes from a cryptographically secure generator,
// written as 64 hex characters. Not a JWT: it carries no data, it's just an
// unguessable ID that we look up in the database.
export function generateRefreshToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

// We store SHA-256(token), never the token itself. SHA-256 (fast) is fine here
// because the token is already long and random; bcrypt (slow) is only needed
// for human-chosen passwords, which are short and guessable.
export function hashRefreshToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function refreshTokenExpiry(): Date {
  return new Date(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000);
}
