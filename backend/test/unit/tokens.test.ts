import jwt from 'jsonwebtoken';
import {
  generateRefreshToken,
  hashRefreshToken,
  signAccessToken,
  verifyAccessToken,
} from '../../src/modules/auth/tokens';

// UNIT tests: test one small piece of code in isolation (no HTTP, no database).

describe('access tokens (JWT)', () => {
  it('signs a token that verifies back to the same payload', () => {
    const token = signAccessToken({ sub: 42, role: 'MANAGER' });
    const nowSeconds = Math.floor(Date.now() / 1000);
    const { exp, ...payload } = verifyAccessToken(token);
    expect(payload).toEqual({ sub: 42, role: 'MANAGER' });
    // exp (seconds) = about 15 minutes from now (live updates hang up then)
    expect(exp - nowSeconds).toBeGreaterThanOrEqual(15 * 60 - 1);
    expect(exp - nowSeconds).toBeLessThanOrEqual(15 * 60 + 1);
  });

  it('rejects a token whose payload was tampered with', () => {
    const token = signAccessToken({ sub: 42, role: 'MEMBER' });
    const [header, , signature] = token.split('.');
    // Attacker changes the role to ADMIN but can't produce a valid signature
    const forgedPayload = Buffer.from(JSON.stringify({ sub: 42, role: 'ADMIN' })).toString('base64url');
    expect(() => verifyAccessToken(`${header}.${forgedPayload}.${signature}`)).toThrow();
  });

  it('rejects a token signed with a different secret', () => {
    const token = jwt.sign({ sub: 1, role: 'ADMIN' }, 'some-other-secret-that-is-also-long-enough');
    expect(() => verifyAccessToken(token)).toThrow();
  });

  it('rejects an expired token', () => {
    const token = jwt.sign({ sub: 1, role: 'ADMIN' }, process.env.JWT_ACCESS_SECRET!, { expiresIn: -10 });
    expect(() => verifyAccessToken(token)).toThrow(/expired/);
  });

  it('rejects the "none" algorithm (unsigned token)', () => {
    const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(JSON.stringify({ sub: 1, role: 'ADMIN' })).toString('base64url');
    expect(() => verifyAccessToken(`${header}.${payload}.`)).toThrow();
  });
});

describe('refresh tokens', () => {
  it('generates long, unique random tokens', () => {
    const a = generateRefreshToken();
    const b = generateRefreshToken();
    expect(a).toMatch(/^[0-9a-f]{64}$/); // 32 random bytes as hex
    expect(a).not.toBe(b);
  });

  it('hashes deterministically (same input -> same hash) and never returns the token itself', () => {
    const token = generateRefreshToken();
    expect(hashRefreshToken(token)).toBe(hashRefreshToken(token));
    expect(hashRefreshToken(token)).not.toBe(token);
  });
});
