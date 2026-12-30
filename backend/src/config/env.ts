import { z } from 'zod';
import { sharedEnv } from './shared-env';

// API server settings. All configuration comes from environment variables (12-factor app).
// We VALIDATE them once at startup: if something is missing or wrong, the app
// refuses to start with a clear message, instead of failing later in a
// confusing way (e.g. signing tokens with an empty secret).
// (Settings the worker uses too, like NODE_ENV, LOG_LEVEL and REDIS_URL, are
// validated in shared-env.ts and merged in below.)
const envSchema = z.object({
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

  // How many proxies stand in front of the API and add to X-Forwarded-For:
  //   1 = Nginx (or Vite in development)
  //   2 = Caddy (HTTPS) + Nginx, as in docker-compose.deploy.yml
  // Too low: everyone looks like the proxy and shares ONE login limit.
  // Too high: a visitor can fake their address and dodge the limit.
  TRUST_PROXY_HOPS: z.coerce.number().int().min(1).max(5).default(1),

  // All attachments together may use this much disk (MB). A public demo
  // without a limit could be filled up by anyone.
  UPLOAD_TOTAL_LIMIT_MB: z.coerce.number().int().positive().default(2000),

  // Max API requests per IP address per minute, all endpoints together. Far
  // more than a person needs; stops a script from flooding the server.
  API_RATE_LIMIT_PER_MINUTE: z.coerce.number().int().positive().default(600),

  // "true" ONLY for a public demo where many strangers share the same logins.
  // Normally, reusing an old refresh token (likely stolen) logs that user out
  // everywhere; with shared logins, one visitor would log out all the others.
  SHARED_DEMO_LOGINS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((value) => value === 'true'),

  // Max login/register attempts per IP address per 15 minutes.
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(10),

  // Websites (origins) allowed to call this API from a browser, comma-separated:
  //   CORS_ORIGINS=https://app.example.com,https://admin.example.com
  // Empty (default) = no other website may call it. Our own frontend doesn't
  // need an entry: Nginx/Vite serve it from the SAME origin as the API.
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((value) =>
      value
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean),
    )
    .pipe(
      z.array(
        // The browser sends e.g. "https://app.example.com" (no path, no
        // trailing slash) and the match is exact, so reject anything else.
        z.string().refine(isOrigin, 'Each CORS origin must look like https://app.example.com'),
      ),
    ),
});

function isOrigin(value: string): boolean {
  try {
    return new URL(value).origin === value;
  } catch {
    return false;
  }
}

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment variables:');
  for (const issue of parsed.error.issues) {
    console.error(`  ${issue.path.join('.')}: ${issue.message}`);
  }
  process.exit(1);
}

export const env = { ...sharedEnv, ...parsed.data };
