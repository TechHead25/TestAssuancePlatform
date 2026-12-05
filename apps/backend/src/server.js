/**
 * [SHRISH] Express API entry point — listens on PORT (default 4000).
 */
import { env } from './config/env.js';
import { connectMongo, disconnectMongo } from './config/connections.js';
import { createLogger } from './config/logger.js';
import { createApp } from './api/app.js';
import { createQueueProducer } from './api/queue.producer.js';
import { TestRun } from './models/TestRun.model.js';

const log = createLogger('server');

async function main() {
  await connectMongo();
  await TestRun.syncIndexes(); // guarantees the (projectId, idempotencyKey) unique index exists
  log.info('MongoDB connected');

  const producer = createQueueProducer();
  const app = createApp({ producer });

  const server = app.listen(env.port, () => {
    log.info(`API listening on http://localhost:${env.port}  (docs: http://localhost:${env.port}/api/docs)`);
    if (env.allowPrivateTargets) log.warn('ALLOW_PRIVATE_TARGETS=true — SSRF guard allows private addresses (dev only)');
  });

  const shutdown = async (signal) => {
    log.info(`${signal} received, shutting down`);
    server.close();
    await producer.close().catch(() => {});
    await disconnectMongo().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  log.error('API failed to start', { message: err.message });
  process.exit(1);
});
