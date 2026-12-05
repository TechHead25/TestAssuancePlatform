/** MongoDB + Redis connection helpers used by both the API and the worker. */
import mongoose from 'mongoose';
import IORedis from 'ioredis';
import { env } from './env.js';

export async function connectMongo(uri = env.mongoUri) {
  mongoose.set('strictQuery', true);
  if (mongoose.connection.readyState === 1) return mongoose.connection;
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 });
  return mongoose.connection;
}

export async function disconnectMongo() {
  await mongoose.disconnect();
}

/**
 * BullMQ requires maxRetriesPerRequest: null for blocking connections.
 * Upstash / TLS URLs (rediss://) work out of the box with ioredis.
 */
export function createRedisConnection(url = env.redisUrl, opts = {}) {
  return new IORedis(url, {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    lazyConnect: false,
    ...opts,
  });
}

export function mongoState() {
  return ['disconnected', 'connected', 'connecting', 'disconnecting'][mongoose.connection.readyState] ?? 'unknown';
}
