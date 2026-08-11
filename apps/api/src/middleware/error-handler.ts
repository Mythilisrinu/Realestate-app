import type { ErrorRequestHandler, RequestHandler } from 'express';
import multer from 'multer';
import { ZodError } from 'zod';
import { isProduction } from '../config/env.js';
import {
  AppError,
  InternalError,
  NotFoundError,
  PG_ERROR,
  TooManyRequestsError,
  ValidationError,
  isPgError,
} from '../shared/errors.js';
import { toFieldIssues } from './validate.js';

/**
 * The single exit point for every failed request.
 *
 * Responsibilities, in order:
 *   - normalise anything thrown anywhere into an `AppError`
 *   - log 5xx with the full stack, 4xx at warn level (they are client errors,
 *     not incidents)
 *   - emit one stable JSON shape, and never leak internals in production
 */
export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  const appError = normalise(error);

  const log = req.log ?? console;
  const payload = { err: error, requestId: req.id, path: req.originalUrl, method: req.method };

  if (appError.statusCode >= 500) {
    log.error(payload, appError.message);
  } else {
    log.warn(payload, appError.message);
  }

  if (appError instanceof TooManyRequestsError) {
    res.setHeader('Retry-After', String(appError.retryAfterSeconds));
  }

  // In production a 500 says nothing beyond "something broke" — the request id
  // is how support correlates it with the stack trace in the log aggregator.
  const message =
    appError.statusCode >= 500 && isProduction ? 'An unexpected error occurred.' : appError.message;

  res.status(appError.statusCode).json({
    success: false,
    error: {
      code: appError.code,
      message,
      ...(appError.details ? { details: appError.details } : {}),
      requestId: req.id,
    },
  });
};

function normalise(error: unknown): AppError {
  if (error instanceof AppError) return error;

  if (error instanceof ZodError) return new ValidationError(toFieldIssues(error));

  if (error instanceof multer.MulterError) {
    switch (error.code) {
      case 'LIMIT_FILE_SIZE':
        return new AppError(413, 'PAYLOAD_TOO_LARGE', 'The uploaded file exceeds the size limit.');
      case 'LIMIT_FILE_COUNT':
      case 'LIMIT_UNEXPECTED_FILE':
        return new AppError(400, 'BAD_REQUEST', 'Too many files, or an unexpected file field.');
      default:
        return new AppError(400, 'BAD_REQUEST', `Upload failed: ${error.message}`);
    }
  }

  // body-parser marks malformed JSON with `type: 'entity.parse.failed'`.
  if (
    typeof error === 'object' &&
    error !== null &&
    (error as { type?: string }).type === 'entity.parse.failed'
  ) {
    return new AppError(400, 'BAD_REQUEST', 'Request body is not valid JSON.');
  }

  if (isPgError(error, PG_ERROR.FOREIGN_KEY_VIOLATION)) {
    return new AppError(400, 'BAD_REQUEST', 'A referenced record does not exist.');
  }
  if (isPgError(error, PG_ERROR.CHECK_VIOLATION)) {
    return new AppError(422, 'VALIDATION_ERROR', 'A field failed a database constraint.');
  }
  // Statement timeout — surfaced as 503 so clients know it is worth retrying.
  if (isPgError(error, '57014')) {
    return new AppError(503, 'SERVICE_UNAVAILABLE', 'The request took too long and was cancelled.');
  }

  return new InternalError(error instanceof Error ? error.message : 'Unknown error', error);
}

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new NotFoundError(`Route ${req.method} ${req.originalUrl}`));
};
