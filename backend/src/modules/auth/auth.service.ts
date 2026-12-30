import { env } from '../../config/env';
import { prisma } from '../../db/prisma';
import type { Role } from '../../generated/prisma/client';
import { conflict, unauthorized } from '../../lib/errors';
import { publicUserFields } from '../users/user.fields';
import type { LoginInput, RegisterInput } from './auth.schemas';
import { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } from './password';
import { generateRefreshToken, hashRefreshToken, refreshTokenExpiry, signAccessToken } from './tokens';

// The SERVICE layer holds the business logic. It knows nothing about HTTP
// (no req/res); it takes plain data and returns plain data or throws AppError.
// That keeps it easy to test and reuse.

// Issue a new access token + refresh token pair for a user (= a login session).
async function createSession(user: { id: number; role: Role }) {
  const refreshToken = generateRefreshToken();
  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: hashRefreshToken(refreshToken),
      expiresAt: refreshTokenExpiry(),
    },
  });
  return {
    accessToken: signAccessToken({ sub: user.id, role: user.role }),
    refreshToken,
  };
}

export async function register(input: RegisterInput) {
  const existing = await prisma.user.findUnique({ where: { email: input.email } });
  if (existing) {
    throw conflict('An account with this email already exists', 'EMAIL_TAKEN');
  }

  // New accounts are always MEMBER. Only an admin can promote someone later;
  // the role is never taken from the request.
  const user = await prisma.user.create({
    data: {
      name: input.name,
      email: input.email,
      passwordHash: await hashPassword(input.password),
    },
    select: publicUserFields,
  });

  return { user, ...(await createSession(user)) };
}

export async function login(input: LoginInput) {
  const user = await prisma.user.findUnique({ where: { email: input.email } });

  // Always run bcrypt (against a dummy hash if the user doesn't exist), and
  // always return the SAME message, so attackers can't tell whether an email
  // is registered (neither from the message nor from the response time).
  const passwordOk = await verifyPassword(input.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
  if (!user || !passwordOk) {
    throw unauthorized('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  const { passwordHash: _omit, ...publicUser } = user;
  return { user: publicUser, ...(await createSession(user)) };
}

// REFRESH TOKEN ROTATION: every refresh "uses up" the old refresh token and
// issues a new one. If an attacker steals a refresh token and the real user
// (or the attacker) uses it after it was already rotated, we see a REVOKED
// token being reused -> a sign of theft -> revoke ALL of that user's sessions.
export async function refresh(refreshToken: string | undefined) {
  if (!refreshToken) {
    throw unauthorized('No refresh token', 'NO_REFRESH_TOKEN');
  }

  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashRefreshToken(refreshToken) },
    include: { user: { select: { id: true, role: true } } },
  });

  if (!stored) {
    throw unauthorized('Invalid refresh token', 'INVALID_REFRESH_TOKEN');
  }

  if (stored.revokedAt) {
    // Reuse of an old token: log the user out everywhere. (Not on a public
    // demo with shared logins: "the user" is then many different visitors.
    // The old token itself is refused either way.)
    if (!env.SHARED_DEMO_LOGINS) {
      await prisma.refreshToken.updateMany({
        where: { userId: stored.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    throw unauthorized('Refresh token reuse detected; please log in again', 'REFRESH_TOKEN_REUSED');
  }

  if (stored.expiresAt < new Date()) {
    throw unauthorized('Refresh token expired', 'REFRESH_TOKEN_EXPIRED');
  }

  // Revoke the old token. The `revokedAt: null` condition makes this safe if
  // two requests race: only ONE of them can flip it, the other gets count 0.
  const { count } = await prisma.refreshToken.updateMany({
    where: { id: stored.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (count === 0) {
    throw unauthorized('Refresh token already used', 'REFRESH_TOKEN_REUSED');
  }

  return createSession(stored.user);
}

export async function logout(refreshToken: string | undefined) {
  if (!refreshToken) return; // already logged out: nothing to do
  await prisma.refreshToken.updateMany({
    where: { tokenHash: hashRefreshToken(refreshToken), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function getCurrentUser(userId: number) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: publicUserFields });
  if (!user) {
    // Token was valid but the account was deleted since
    throw unauthorized('User no longer exists');
  }
  return user;
}
