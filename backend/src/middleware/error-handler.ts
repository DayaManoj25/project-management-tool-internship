import type { ErrorRequestHandler, RequestHandler } from 'express';
import { AppError } from '../lib/errors';
import { logger } from '../lib/logger';

// Runs when no route matched the URL -> consistent 404 JSON instead of
// Express' default HTML page.
export const notFoundHandler: RequestHandler = (req, res) => {
  res.status(404).json({
    error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.path} not found` },
  });
};

// Error-handling middleware: Express recognises it by its FOUR parameters
// (err, req, res, next). Any error thrown in a route (or a rejected promise:
// Express 5 catches those automatically) ends up here.
export const errorHandler: ErrorRequestHandler = (err, req, res, _next) => {
  // Errors we created on purpose: send their status, code and message.
  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) },
    });
    return;
  }

  // Malformed JSON in the request body (thrown by express.json())
  if (err?.type === 'entity.parse.failed') {
    res.status(400).json({ error: { code: 'INVALID_JSON', message: 'Request body is not valid JSON' } });
    return;
  }

  // Other client mistakes detected by Express' body parser carry their own
  // 4xx status, e.g. body over 100 kB -> 413, unsupported encoding -> 415.
  // `expose: true` marks their message as safe to show to the client.
  if (err?.expose && typeof err.status === 'number' && err.status >= 400 && err.status < 500) {
    const code = err.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST';
    res.status(err.status).json({ error: { code, message: err.message } });
    return;
  }

  // Anything else is a bug or an outage. Log the details for us (with the
  // request ID, via req.log), but send the client only a generic message:
  // stack traces can leak internals to attackers.
  (req.log ?? logger).error({ err }, 'Unhandled error');
  res.status(500).json({ error: { code: 'INTERNAL_ERROR', message: 'Something went wrong' } });
};
