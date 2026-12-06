/**
 * Environment-driven configuration shared by the API (server.js) and worker (worker.js).
 * Works against local Docker services or cloud MongoDB Atlas / Upstash Redis — just
 * change MONGO_URI / REDIS_URL.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const here = path.dirname(fileURLToPath(import.meta.url));
// Load repo-root .env first, then apps/backend/.env (later files don't override earlier ones).
dotenv.config({ path: path.resolve(here, '../../../../.env') });
dotenv.config({ path: path.resolve(here, '../../.env') });

const bool = (v, d = false) => (v == null || v === '' ? d : ['1', 'true', 'yes'].includes(String(v).toLowerCase()));
const int = (v, d) => (Number.isFinite(Number(v)) && v !== '' && v != null ? Number(v) : d);

const nodeEnv = process.env.NODE_ENV ?? 'development';

export const env = Object.freeze({
  nodeEnv,
  isProd: nodeEnv === 'production',
  isTest: nodeEnv === 'test' || Boolean(process.env.VITEST),
  port: int(process.env.PORT, 4000),
  mongoUri: process.env.MONGO_URI ?? 'mongodb://localhost:27017/assurance',
  redisUrl: process.env.REDIS_URL ?? 'redis://localhost:6379',
  jwtSecret: process.env.JWT_SECRET ?? 'dev-only-insecure-secret-change-me-please-32ch',
  jwtExpiresIn: process.env.JWT_EXPIRES_IN ?? '8h',
  corsOrigin: (process.env.CORS_ORIGIN ?? 'http://localhost:5173').split(',').map((s) => s.trim()),
  /** Dev escape hatch to scan apps on localhost. NEVER enable in production. */
  allowPrivateTargets: bool(process.env.ALLOW_PRIVATE_TARGETS, false),
  /**
   * Public self-registration. When false, only the very first account (the bootstrap
   * ADMIN) can register; further users are created with `node src/config/create-user.js`.
   */
  allowRegistration: bool(process.env.ALLOW_REGISTRATION, true),
  workerConcurrency: int(process.env.WORKER_CONCURRENCY, 2),
  jobTimeoutMs: int(process.env.WORKER_JOB_TIMEOUT_MS, 5 * 60_000),
  trivyBin: process.env.TRIVY_BIN ?? 'trivy',
  semgrepBin: process.env.SEMGREP_BIN ?? 'semgrep',
  authRateLimitMax: int(process.env.AUTH_RATE_LIMIT_MAX, 50),
  /**
   * Optional AI fix suggestions. Provider is AI_PROVIDER, or picked from whichever key is set
   * (Gemini first). AI_MODEL overrides the provider's default model. No key = feature disabled.
   */
  geminiApiKey: process.env.GEMINI_API_KEY || '',
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || '',
  aiProvider: (process.env.AI_PROVIDER || (process.env.GEMINI_API_KEY ? 'gemini' : process.env.ANTHROPIC_API_KEY ? 'anthropic' : 'gemini')).toLowerCase(),
  aiModel: process.env.AI_MODEL || '',
  aiRateLimitMax: int(process.env.AI_RATE_LIMIT_MAX, 30), // per user per hour
});

if (env.isProd && env.jwtSecret.startsWith('dev-only')) {
  throw new Error('JWT_SECRET must be set in production');
}
if (env.isProd && env.allowPrivateTargets) {
  throw new Error('ALLOW_PRIVATE_TARGETS must not be enabled in production');
}
