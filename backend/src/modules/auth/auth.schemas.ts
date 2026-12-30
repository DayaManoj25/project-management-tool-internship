import { z } from 'zod';

// Input rules for each endpoint. Zod checks the shape AND cleans the data
// (trim spaces, lowercase emails). Unknown fields are dropped, so a client
// can't sneak in e.g. { "role": "ADMIN" } during registration.

const email = z.string().trim().toLowerCase().pipe(z.email('Must be a valid email address'));

export const registerSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  email,
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    // bcrypt only uses the first 72 BYTES of a password and silently ignores
    // the rest, so we reject longer ones instead of pretending they're used.
    .refine(
      (p) => Buffer.byteLength(p, 'utf8') <= 72,
      'Password is too long: 72 characters at most (fewer with accents or non-Latin letters)',
    ),
});

export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'Password is required'),
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
