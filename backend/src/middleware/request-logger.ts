import { randomUUID } from 'node:crypto';
import { pinoHttp } from 'pino-http';
import { logger } from '../lib/logger';

// Only accept a request ID from outside if it is short and harmless.
// (Nginx sends a 32-character hex ID; anything odd is replaced, so nobody can
// inject fake log lines or huge values through this header.)
const SAFE_REQUEST_ID = /^[A-Za-z0-9-]{1,64}$/;

// Logs ONE line per request when it finishes: method, URL, status, duration.
// Every request gets a REQUEST ID (a.k.a. correlation ID):
//  - reused from the X-Request-Id header that Nginx adds, or newly generated
//  - attached to every log line written while handling that request (req.log)
//  - sent back in the X-Request-Id response header
// When a user reports "it failed", that ID finds the exact log lines.
export const requestLogger = pinoHttp({
  logger,
  genReqId: (req, res) => {
    const incoming = req.headers['x-request-id'];
    const id = typeof incoming === 'string' && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
    res.setHeader('X-Request-Id', id);
    return id;
  },
  // 5xx = our bug (error), 4xx = client mistake (warn), everything else = info
  customLogLevel: (_req, res, err) => {
    if (err || res.statusCode >= 500) return 'error';
    if (res.statusCode >= 400) return 'warn';
    return 'info';
  },
  // Docker calls the health check every few seconds; logging it would bury
  // the useful lines.
  autoLogging: { ignore: (req) => req.url === '/api/v1/health' },
  // Keep request lines short: no headers at all (they can contain tokens),
  // and the path WITHOUT the query string, because queries can hold personal
  // data (e.g. ?search=jane.doe@company.com). Privacy by default.
  serializers: {
    req: (req) => ({ id: req.id, method: req.method, path: String(req.url).split('?')[0] }),
    res: (res) => ({ statusCode: res.statusCode }),
  },
});
