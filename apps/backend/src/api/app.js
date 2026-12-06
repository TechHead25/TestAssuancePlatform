import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import swaggerUi from 'swagger-ui-express';
import { API_PREFIX } from '@assurance/shared';
import { env } from '../config/env.js';
import { mongoState } from '../config/connections.js';
import { errorHandler, notFoundHandler } from '../middleware/errors.js';
import { authRoutes } from './auth.routes.js';
import { projectRoutes } from './project.routes.js';
import { runRoutes } from './run.routes.js';
import { statsRoutes } from './stats.routes.js';
import { openApiSpec } from './swagger.js';
import { createAiSuggester } from './aiSuggest.js';

/**
 * Build the Express app. Dependencies are injected so tests can use an in-memory queue.
 * @param {{ producer: { enqueueRun: Function, ping?: Function }, ai?: ReturnType<typeof createAiSuggester> }} deps
 */
export function createApp({
  producer,
  ai = createAiSuggester({
    provider: env.aiProvider,
    apiKey: env.aiProvider === 'gemini' ? env.geminiApiKey : env.anthropicApiKey,
    model: env.aiModel,
  }),
}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  // CSP disabled: this service only returns JSON plus the Swagger UI page.
  app.use(helmet({ contentSecurityPolicy: false }));
  app.use(cors({ origin: env.corsOrigin, credentials: false }));
  app.use(express.json({ limit: '100kb' }));

  const api = express.Router();

  api.get('/health', async (_req, res) => {
    let redis = 'unknown';
    try {
      redis = (await producer.ping?.()) ? 'connected' : 'disconnected';
    } catch {
      redis = 'disconnected';
    }
    const mongo = mongoState();
    const ok = mongo === 'connected' && redis === 'connected';
    res.status(ok ? 200 : 503).json({ status: ok ? 'ok' : 'degraded', mongo, redis, time: new Date().toISOString() });
  });

  api.get('/openapi.json', (_req, res) => res.json(openApiSpec));
  api.use('/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec, { customSiteTitle: 'Assurance Orchestrator API' }));

  api.use('/auth', authRoutes());
  api.use('/projects', projectRoutes());
  api.get('/ai/status', (_req, res) => res.json({ enabled: ai.enabled, provider: ai.enabled ? ai.provider : null, model: ai.enabled ? ai.model : null }));
  api.use('/runs', runRoutes({ producer, ai }));
  api.use('/stats', statsRoutes());

  app.use(API_PREFIX, api);
  app.get('/', (_req, res) => res.redirect(`${API_PREFIX}/docs`));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
