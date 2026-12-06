import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../config/logger.js';

let isConnected = false;

export function isMongoConnected(): boolean {
  return isConnected && mongoose.connection.readyState === 1;
}

export async function connectMongo(customUri?: string): Promise<typeof mongoose> {
  const uri = customUri || (env.NODE_ENV === 'test' && env.MONGODB_TEST_URI ? env.MONGODB_TEST_URI : env.MONGODB_URI);

  mongoose.connection.on('connected', () => {
    isConnected = true;
    logger.info({ uri: uri.replace(/:([^:@]+)@/, ':***@') }, 'MongoDB connection established');
  });

  mongoose.connection.on('error', (err) => {
    isConnected = false;
    logger.error({ err }, 'MongoDB connection error');
  });

  mongoose.connection.on('disconnected', () => {
    isConnected = false;
    logger.warn('MongoDB connection lost');
  });

  await mongoose.connect(uri, {
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 10000,
  });

  isConnected = true;
  return mongoose;
}

export async function disconnectMongo(): Promise<void> {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
    isConnected = false;
    logger.info('MongoDB disconnected cleanly');
  }
}

export async function checkMongoHealth(): Promise<{ status: 'connected' | 'disconnected'; latencyMs?: number; message?: string }> {
  try {
    if (mongoose.connection.readyState !== 1) {
      return { status: 'disconnected', message: 'Mongoose state is not connected' };
    }
    const start = performance.now();
    await mongoose.connection.db?.admin().ping();
    const latencyMs = Math.round(performance.now() - start);
    return { status: 'connected', latencyMs };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown MongoDB error';
    return { status: 'disconnected', message };
  }
}
