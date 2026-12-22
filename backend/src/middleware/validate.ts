import type { RequestHandler } from 'express';
import type { z, ZodType } from 'zod';
import { AppError } from '../lib/errors';

// Checks `data` against a Zod schema and returns the CLEANED, typed result
// (trimmed, lowercased, numbers converted, unknown fields removed).
// Invalid -> 400 with a list of what's wrong:
//   { "error": { "code": "VALIDATION_ERROR", "details": [{ "field": "page", ... }] } }
// "Never trust the client": every endpoint validates its input.
export function parseOrThrow<S extends ZodType>(schema: S, data: unknown): z.output<S> {
  const result = schema.safeParse(data);
  if (!result.success) {
    const details = result.error.issues.map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message,
    }));
    throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed', details);
  }
  return result.data;
}

// Middleware version for request BODIES: validates BEFORE the handler runs and
// replaces req.body with the cleaned data.
// (URL params and query strings are validated inside the controller with
// parseOrThrow instead: Express types them as strings, and in Express 5
// req.query is read-only, so a middleware can't replace it.)
export function validateBody(schema: ZodType): RequestHandler {
  return (req, _res, next) => {
    req.body = parseOrThrow(schema, req.body ?? {});
    next();
  };
}
