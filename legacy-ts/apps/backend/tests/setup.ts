import { beforeAll, afterAll, afterEach } from 'vitest';
import mongoose from 'mongoose';
import { connectMongo, disconnectMongo } from '../src/db/mongo.js';
import { getRedisClient, disconnectRedis } from '../src/db/redis.js';

beforeAll(async () => {
  process.env.NODE_ENV = 'test';
  await connectMongo();
  getRedisClient();
});

afterEach(async () => {
  // Clean collections in test database to guarantee test isolation
  if (mongoose.connection.readyState === 1 && mongoose.connection.db) {
    const collections = await mongoose.connection.db.collections();
    for (const collection of collections) {
      await collection.deleteMany({});
    }
  }

  // Clear test keys in Redis test database
  const redis = getRedisClient();
  await redis.flushdb();
});

afterAll(async () => {
  await disconnectMongo();
  await disconnectRedis();
});
