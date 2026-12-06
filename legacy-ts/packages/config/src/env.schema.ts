import { z } from 'zod';

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  API_PREFIX: z.string().default('/api/v1'),
  CLIENT_ORIGIN: z.string().default('http://localhost:5173'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),

  // JWT Security Secrets
  JWT_ACCESS_SECRET: z.string().min(32, {
    message: 'JWT_ACCESS_SECRET must be at least 32 characters long for cryptographic safety.',
  }),
  JWT_REFRESH_SECRET: z.string().min(32, {
    message: 'JWT_REFRESH_SECRET must be at least 32 characters long for cryptographic safety.',
  }),
  JWT_ACCESS_EXPIRES_IN: z.string().default('15m'),
  JWT_REFRESH_EXPIRES_IN: z.string().default('7d'),

  // Security Tokens & Bootstrap
  BOOTSTRAP_TOKEN: z.string().min(16).optional(),

  // Rate Limiting
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(50),
  AUTH_RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive().default(900000), // 15 minutes

  // Databases
  MONGODB_URI: z.string().min(1, { message: 'MONGODB_URI is required' }),
  MONGODB_TEST_URI: z.string().optional(),

  REDIS_HOST: z.string().default('localhost'),
  REDIS_PORT: z.coerce.number().int().positive().default(6379),
  REDIS_PASSWORD: z.string().optional(),
  REDIS_DB: z.coerce.number().int().min(0).default(0),
  REDIS_TEST_DB: z.coerce.number().int().min(0).default(1),

  // Worker Queue Settings
  BULLMQ_CONCURRENCY: z.coerce.number().int().positive().default(2),
  WORKER_JOB_TIMEOUT_MS: z.coerce.number().int().positive().default(600000),
});

export type EnvConfig = z.infer<typeof envSchema>;

export function validateEnv(rawEnv: NodeJS.ProcessEnv): EnvConfig {
  const result = envSchema.safeParse(rawEnv);
  if (!result.success) {
    const errorDetails = result.error.issues
      .map((issue) => `  - [${issue.path.join('.')}]: ${issue.message}`)
      .join('\n');
    throw new Error(
      `CRITICAL: Environment configuration validation failed!\n${errorDetails}\nPlease check your .env file.`
    );
  }
  return result.data;
}
