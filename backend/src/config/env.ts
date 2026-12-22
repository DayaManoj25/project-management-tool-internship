import { z } from 'zod';

// All configuration comes from environment variables (12-factor app).
// We VALIDATE them once at startup: if something is missing or wrong, the app
// refuses to start with a clear message, instead of failing later in a
// confusing way (e.g. signing tokens with an empty secret).
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),

  // Secret used to SIGN access tokens (JWT). Anyone who knows it can forge
  // tokens, so it must be long and random, and never committed to git.
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET must be at least 32 characters'),
  // How long an access token is valid: short, so a stolen token expires quickly.
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  // How long a refresh token (login session) lasts.
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().positive().default(7),

  // Secure cookies are only sent over HTTPS. Must be "true" in a real deployment;
  // "false" locally because http://localhost has no HTTPS.
  COOKIE_SECURE: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),

  // Max login/register attempts per IP address per 15 minutes.
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment variables:');
  for (const issue of parsed.error.issues) {
    console.error(`  ${issue.path.join('.')}: ${issue.message}`);
  }
  process.exit(1);
}

export const env = parsed.data;
