import bcrypt from 'bcryptjs';

// bcrypt "cost factor": the hash is computed 2^10 = 1024 times. That makes ONE
// login take ~50-100 ms (fine for users), but makes guessing billions of
// passwords from a leaked database extremely slow for attackers.
// Raise it as hardware gets faster (each +1 doubles the time).
const BCRYPT_ROUNDS = 10;

export function hashPassword(plain: string): Promise<string> {
  // bcrypt generates a random SALT and stores it inside the hash string, so the
  // same password gives a different hash every time (defeats "rainbow tables").
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

export function verifyPassword(plain: string, hash: string): Promise<boolean> {
  // Re-hashes the input with the salt stored in `hash` and compares.
  return bcrypt.compare(plain, hash);
}

// A valid hash of a random password, used when a login email doesn't exist.
// We still run bcrypt.compare against it, so "unknown email" takes the same
// time as "wrong password". Otherwise attackers could measure response times
// to find out which emails are registered (a "timing attack").
export const DUMMY_PASSWORD_HASH = bcrypt.hashSync('not-a-real-password-just-for-timing', BCRYPT_ROUNDS);
