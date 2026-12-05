/**
 * [ALOK] Standalone background worker process. Scale horizontally with
 *   docker compose up --scale worker=2
 */
import { Worker } from 'bullmq';
import { QUEUE_NAME } from '@assurance/shared';
import { env } from './config/env.js';
import { connectMongo, createRedisConnection, disconnectMongo } from './config/connections.js';
import { createLogger } from './config/logger.js';
import { getAdapter, listAdapters } from './adapters/registry.js';
import { assertSafeUrl, isUrlAllowed } from './middleware/ssrf.middleware.js';
import { createProcessor, createRequeuer, defaultWorkerId } from './worker/consumer.js';
import { startStaleSweeper } from './worker/staleSweeper.js';
import { AbortReason } from './worker/cancellation.js';

const log = createLogger('worker');

async function main() {
  await connectMongo();
  log.info('MongoDB connected');

  const workerId = defaultWorkerId();
  const active = new Set();
  const requeuer = createRequeuer(createRedisConnection());

  const processor = createProcessor({
    getAdapter,
    guardUrl: (url) => assertSafeUrl(url),
    isUrlAllowed: (url) => isUrlAllowed(url),
    workerId,
    jobTimeoutMs: env.jobTimeoutMs,
    active,
    logger: log,
  });

  const worker = new Worker(QUEUE_NAME, processor, {
    connection: createRedisConnection(),
    concurrency: env.workerConcurrency,
    lockDuration: 30_000,
    maxStalledCount: 2,
  });

  worker.on('ready', () => log.info(`Worker ${workerId} ready (concurrency ${env.workerConcurrency}; adapters: ${listAdapters().join(', ')})`));
  worker.on('active', (job) => log.info(`Job ${job.id} started`, { runId: job.data.runId }));
  worker.on('completed', (job, result) => log.info(`Job ${job.id} done`, result ?? {}));
  worker.on('failed', (job, err) => log.warn(`Job ${job?.id} attempt failed: ${err.message}`, { attemptsMade: job?.attemptsMade }));
  worker.on('error', (err) => log.error(`Worker error: ${err.message}`));

  const sweeper = startStaleSweeper({ enqueue: (run, attempt) => requeuer.enqueue(run, attempt), log });
  sweeper.tick();

  const shutdown = async (signal) => {
    log.info(`${signal} received — releasing ${active.size} active run(s)`);
    sweeper.stop();
    for (const c of active) c.abort(AbortReason.SHUTDOWN);
    await worker.close().catch(() => {});
    await requeuer.close().catch(() => {});
    await disconnectMongo().catch(() => {});
    process.exit(0);
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  log.error('Worker failed to start', { message: err.message });
  process.exit(1);
});
