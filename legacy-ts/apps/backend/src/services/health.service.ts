import { checkMongoHealth } from '../db/mongo.js';
import { checkRedisHealth } from '../db/redis.js';
import { LivenessStatus, ReadinessStatus } from '@assurance/shared';

const startTime = Date.now();
const appVersion = '0.1.0';

export function getLiveness(): LivenessStatus {
  return {
    status: 'ok',
    uptimeSeconds: Math.floor((Date.now() - startTime) / 1000),
    timestamp: new Date().toISOString(),
    version: appVersion,
  };
}

export async function getReadiness(): Promise<ReadinessStatus> {
  const [mongoHealth, redisHealth] = await Promise.all([
    checkMongoHealth(),
    checkRedisHealth(),
  ]);

  const isReady = mongoHealth.status === 'connected' && redisHealth.status === 'connected';

  return {
    status: isReady ? 'ready' : 'not_ready',
    timestamp: new Date().toISOString(),
    version: appVersion,
    components: {
      mongodb: mongoHealth,
      redis: redisHealth,
    },
  };
}
