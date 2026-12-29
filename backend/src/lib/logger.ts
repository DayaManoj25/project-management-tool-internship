import pino from 'pino';
import { sharedEnv as env } from '../config/shared-env';

// STRUCTURED LOGGING with pino: every log line is one JSON object, e.g.
//   {"level":30,"time":1766400000000,"reqId":"3f1c…","msg":"request completed"}
// Machines (log search tools, Docker log drivers) can filter by any field,
// which plain console.log text can't offer.
// In development the lines are pretty-printed for humans instead (pino-pretty
// is a dev dependency, so it is never loaded in production).
export const logger = pino({
  level: env.LOG_LEVEL,
  // Never write secrets to logs: tokens and cookies are replaced by [REDACTED]
  // even if some code accidentally logs a whole request.
  redact: {
    paths: ['req.headers.authorization', 'req.headers.cookie', 'res.headers["set-cookie"]'],
    censor: '[REDACTED]',
  },
  ...(env.NODE_ENV === 'development' && {
    transport: {
      target: 'pino-pretty',
      options: { singleLine: true, translateTime: 'SYS:HH:MM:ss', ignore: 'pid,hostname' },
    },
  }),
});
