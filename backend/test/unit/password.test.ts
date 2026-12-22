import { hashPassword, verifyPassword } from '../../src/modules/auth/password';

describe('password hashing (bcrypt)', () => {
  it('never stores the plain password', async () => {
    const hash = await hashPassword('Password123!');
    expect(hash).not.toContain('Password123!');
    expect(hash).toMatch(/^\$2[aby]\$10\$/); // bcrypt format, cost factor 10
  });

  it('gives a different hash for the same password each time (random salt)', async () => {
    const [a, b] = await Promise.all([hashPassword('same-password'), hashPassword('same-password')]);
    expect(a).not.toBe(b);
  });

  it('verifies the correct password and rejects a wrong one', async () => {
    const hash = await hashPassword('Password123!');
    await expect(verifyPassword('Password123!', hash)).resolves.toBe(true);
    await expect(verifyPassword('password123!', hash)).resolves.toBe(false);
  });
});
