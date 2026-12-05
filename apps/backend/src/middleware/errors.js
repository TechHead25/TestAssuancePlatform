import { ErrorCode, buildErrorBody } from '@assurance/shared';
import { createLogger } from '../config/logger.js';

const log = createLogger('api');

export class HttpError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
  static badRequest(message, details, code = ErrorCode.VALIDATION_ERROR) {
    return new HttpError(400, code, message, details);
  }
  static unauthorized(message = 'Authentication required') {
    return new HttpError(401, ErrorCode.UNAUTHORIZED, message);
  }
  static forbidden(message = 'You do not have permission to perform this action') {
    return new HttpError(403, ErrorCode.FORBIDDEN, message);
  }
  static notFound(message = 'Resource not found') {
    return new HttpError(404, ErrorCode.NOT_FOUND, message);
  }
  static conflict(message, code = ErrorCode.CONFLICT) {
    return new HttpError(409, code, message);
  }
}

/** Wrap async route handlers so rejections reach the error middleware. */
export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

/** Run a shared-contract validator and throw 400 on failure. */
export function validateBody(validator) {
  return (req, _res, next) => {
    const { valid, errors } = validator(req.body ?? {});
    if (!valid) return next(HttpError.badRequest('Request validation failed', errors));
    next();
  };
}

export function notFoundHandler(req, _res, next) {
  next(HttpError.notFound(`Route ${req.method} ${req.path} not found`));
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, _next) {
  if (err instanceof HttpError) {
    return res.status(err.status).json(buildErrorBody(err.code, err.message, err.details));
  }
  if (err?.name === 'CastError') {
    return res.status(404).json(buildErrorBody(ErrorCode.NOT_FOUND, 'Resource not found'));
  }
  if (err?.name === 'ValidationError') {
    return res.status(400).json(buildErrorBody(ErrorCode.VALIDATION_ERROR, err.message));
  }
  if (err?.type === 'entity.parse.failed') {
    return res.status(400).json(buildErrorBody(ErrorCode.VALIDATION_ERROR, 'Malformed JSON body'));
  }
  log.error('Unhandled error', { path: req.path, message: err?.message, stack: err?.stack });
  res.status(500).json(buildErrorBody(ErrorCode.INTERNAL_ERROR, 'Internal server error'));
}
