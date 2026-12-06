import { Redis, RedisOptions } from 'ioredis';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

let redisClient: Redis | null = null;

export function getRedisOptions(): RedisOptions {
  return {
    host: env.REDIS_HOST,
    port: env.REDIS_PORT,
    password: env.REDIS_PASSWORD || undefined,
    db: env.NODE_ENV === 'test' ? env.REDIS_TEST_DB : env.REDIS_DB,
    maxRetriesPerRequest: null, // Required by BullMQ
    enableReadyCheck: false,
    retryStrategy(times) {
      const delay = Math.min(times * 50, 2000);
      return delay;
    },
  };
}

export function getRedisClient(): Redis {
  if (!redisClient) {
    redisClient = new Redis(getRedisOptions());

    redisClient.on('connect', () => {
      logger.info('Redis connection initiated');
    });

    redisClient.on('ready', () => {
      logger.info('Redis ready to accept commands');
    });

    redisClient.on('error', (err) => {
      logger.error({ err }, 'Redis connection error');
    });
  }
  return redisClient;
}

export async function disconnectRedis(): Promise<void> {
  if (redisClient) {
    await redisClient.quit();
    redisClient = null;
    logger.info('Redis client disconnected cleanly');
  }
}

export async function checkRedisHealth(): Promise<{ status: 'connected' | 'disconnected'; latencyMs?: number; message?: string }> {
  try {
    const client = getRedisClient();
    const start = performance.now();
    const pong = await client.ping();
    const latencyMs = Math.round(performance.now() - start);

    if (pong === 'PONG') {
      return { status: 'connected', latencyMs };
    }
    return { status: 'disconnected', message: `Unexpected response: ${pong}` };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown Redis error';
    return { status: 'disconnected', message };
  }
}
