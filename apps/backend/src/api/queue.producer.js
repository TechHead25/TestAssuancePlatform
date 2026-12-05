/**
 * BullMQ producer. The API only enqueues the minimal job payload defined in
 * packages/shared/src/job.contract.js; MongoDB remains the source of truth.
 */
import { Queue } from 'bullmq';
import { DEFAULT_JOB_OPTIONS, JOB_NAME, QUEUE_NAME, createJobPayload, jobIdFor } from '@assurance/shared';
import { createRedisConnection } from '../config/connections.js';

export function createQueueProducer({ connection = createRedisConnection(), queueName = QUEUE_NAME } = {}) {
  const queue = new Queue(queueName, { connection });

  return {
    queue,
    /**
     * Enqueue a run. The deterministic jobId makes this idempotent: enqueueing the
     * same (run, attempt) twice results in a single BullMQ job.
     */
    async enqueueRun(run, attempt = (run.attemptCount ?? 0) + 1) {
      const payload = createJobPayload({
        runId: run._id ?? run.id,
        projectId: run.projectId?._id ?? run.projectId,
        targetUrl: run.targetUrl,
        adapterType: run.adapterType,
        config: run.config,
      });
      return queue.add(JOB_NAME, payload, { ...DEFAULT_JOB_OPTIONS, jobId: jobIdFor(payload.runId, attempt) });
    },
    async ping() {
      const client = await queue.client;
      return (await client.ping()) === 'PONG';
    },
    async close() {
      await queue.close();
      await connection.quit().catch(() => {});
    },
  };
}

/** In-memory producer used by API tests. */
export function createMemoryProducer() {
  const jobs = new Map();
  return {
    jobs,
    async enqueueRun(run, attempt = (run.attemptCount ?? 0) + 1) {
      const payload = createJobPayload({
        runId: run._id ?? run.id,
        projectId: run.projectId?._id ?? run.projectId,
        targetUrl: run.targetUrl,
        adapterType: run.adapterType,
        config: run.config,
      });
      const id = jobIdFor(payload.runId, attempt);
      if (!jobs.has(id)) jobs.set(id, payload);
      return { id, data: payload };
    },
    async ping() {
      return true;
    },
    async close() {},
  };
}
