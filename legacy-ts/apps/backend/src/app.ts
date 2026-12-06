import express, { Express, Request, Response } from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { requestIdMiddleware } from './middlewares/request-id.middleware.js';
import { errorHandler } from './middlewares/error.middleware.js';
import { apiRateLimiter } from './middlewares/rate-limiter.middleware.js';
import { apiV1Router } from './routes/index.js';
import { docsRouter } from './routes/docs.routes.js';

export function createApp(): Express {
  const app = express();

  // 1. Security Headers via Helmet
  app.use(
    helmet({
      contentSecurityPolicy: false, // Disabled for swagger-ui-express inline assets
      crossOriginEmbedderPolicy: false,
    })
  );

  // 2. Restricted CORS with strict origin validation
  const allowedOrigins =
    env.NODE_ENV === 'production'
      ? [env.CLIENT_ORIGIN]
      : [env.CLIENT_ORIGIN, 'http://localhost:5173', 'http://127.0.0.1:5173'];

  app.use(
    cors({
      origin: (origin, callback) => {
        // Allow server-to-server or curl requests with no origin, or strictly whitelisted client origins
        if (!origin || allowedOrigins.includes(origin)) {
          callback(null, true);
        } else {
          callback(new Error(`Origin ${origin} not allowed by CORS policy`));
        }
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Request-Id'],
    })
  );

  // 3. Request parsing with bounded size limits (DoS protection)
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));
  app.use(cookieParser());

  // 4. Traceability & Request ID
  app.use(requestIdMiddleware);

  // 5. Safe structured logging for incoming requests
  app.use((req, res, next) => {
    const start = performance.now();
    res.on('finish', () => {
      const durationMs = Math.round(performance.now() - start);
      logger.info(
        {
          requestId: req.id,
          method: req.method,
          url: req.originalUrl,
          statusCode: res.statusCode,
          durationMs,
        },
        'HTTP Request Completed'
      );
    });
    next();
  });

  // 6. Documentation
  app.use('/api/docs', docsRouter);

  // 7. API Routes with rate limiting
  app.use(env.API_PREFIX, apiRateLimiter, apiV1Router);

  // 8. 404 Route Handler
  app.use((req: Request, res: Response) => {
    res.status(404).json({
      success: false,
      error: {
        code: 'NOT_FOUND',
        message: `Endpoint ${req.method} ${req.originalUrl} does not exist.`,
      },
      timestamp: new Date().toISOString(),
      requestId: req.id,
    });
  });

  // 9. Centralized Error Handler
  app.use(errorHandler);

  return app;
}
