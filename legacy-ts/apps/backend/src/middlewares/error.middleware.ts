import { Request, Response, NextFunction } from 'express';
import { logger } from '../config/logger.js';
import { AuthenticationError, ConflictError as AuthConflictError } from '../services/auth.service.js';
import { AppError } from '../errors/app-error.js';

export function errorHandler(
  err: unknown,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  const requestId = req.id;

  if (err instanceof AuthenticationError) {
    res.status(401).json({
      success: false,
      error: {
        code: 'AUTHENTICATION_FAILED',
        message: err.message,
      },
      timestamp: new Date().toISOString(),
      requestId,
    });
    return;
  }

  if (err instanceof AuthConflictError) {
    res.status(409).json({
      success: false,
      error: {
        code: 'CONFLICT',
        message: err.message,
      },
      timestamp: new Date().toISOString(),
      requestId,
    });
    return;
  }

  if (err instanceof AppError) {
    res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        details: err.details,
      },
      timestamp: new Date().toISOString(),
      requestId,
    });
    return;
  }

  if (err instanceof Error && err.message.includes('not allowed by CORS policy')) {
    res.status(403).json({
      success: false,
      error: {
        code: 'CSRF_ORIGIN_REJECTED',
        message: err.message,
      },
      timestamp: new Date().toISOString(),
      requestId,
    });
    return;
  }

  logger.error({ err, requestId, url: req.originalUrl, method: req.method }, 'Unhandled API error occurred');

  res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message: 'An unexpected internal error occurred. Please contact system support.',
    },
    timestamp: new Date().toISOString(),
    requestId,
  });
}
