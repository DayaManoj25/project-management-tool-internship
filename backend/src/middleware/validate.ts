import type { RequestHandler } from 'express';
import type { ZodType } from 'zod';
import { AppError } from '../lib/errors';

// Validates req.body against a Zod schema BEFORE the route handler runs.
// - invalid  -> 400 with a list of what's wrong (field + message)
// - valid    -> req.body is replaced by the parsed data (trimmed, lowercased,
//               unknown fields removed), so handlers only see clean input.
// "Never trust the client": every endpoint that accepts input uses this.
export function validateBody(schema: ZodType): RequestHandler {
  return (req, _res, next) => {
    const result = schema.safeParse(req.body ?? {});
    if (!result.success) {
      const details = result.error.issues.map((issue) => ({
        field: issue.path.join('.'),
        message: issue.message,
      }));
      throw new AppError(400, 'VALIDATION_ERROR', 'Validation failed', details);
    }
    req.body = result.data;
    next();
  };
}
