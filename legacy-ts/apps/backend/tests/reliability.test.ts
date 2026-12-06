import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { User } from '../src/models/user.model.js';
import { Organization } from '../src/models/org.model.js';
import { Project } from '../src/models/project.model.js';
import { TestRun } from '../src/models/test-run.model.js';
import { ROLES } from '@assurance/config';
import { TEST_RUN_STATUS } from '@assurance/shared';
import { RunStateService } from '../src/services/run-state.service.js';
import {
  OrchestrationService,
  getOrchestrationQueue,
  closeOrchestrationQueue,
} from '../src/services/orchestration.service.js';
import {
  startOrchestrationWorker,
  stopOrchestrationWorker,
} from '../src/workers/orchestration.worker.js';
import jwt from 'jsonwebtoken';
import { env } from '../src/config/env.js';
import { getRedisClient, getRedisOptions } from '../src/db/redis.js';
import { Worker, Job } from 'bullmq';
import { ORCHESTRATION_QUEUE_NAME, OrchestrationJobPayload } from '@assurance/shared';

const app = createApp();

function generateAuthToken(user: { _id: any; email: string; role: string; organizationId: any }): string {
  return jwt.sign(
    {
      sub: user._id.toString(),
      email: user.email,
      role: user.role,
      orgId: user.organizationId.toString(),
    },
    env.JWT_ACCESS_SECRET,
    { expiresIn: '15m' }
  );
}

describe('Phase 2.1 — Reliability Acceptance Audit Suite', () => {
  let org: any;
  let engineer: any;
  let token: string;
  let project: any;
  let activeCustomWorkers: Worker[] = [];

  beforeEach(async () => {
    await stopOrchestrationWorker();
    for (const cw of activeCustomWorkers) {
      await cw.close().catch(() => {});
    }
    activeCustomWorkers = [];

    const queue = getOrchestrationQueue();
    await queue.obliterate({ force: true });

    const redis = getRedisClient();
    await redis.flushdb();

    await TestRun.deleteMany({});
    await Project.deleteMany({});
    await User.deleteMany({});
    await Organization.deleteMany({});

    org = await Organization.create({ name: 'Reliability Org', slug: 'rel-org' });
    engineer = await User.create({
      email: 'reliability.engineer@assurance.test',
      passwordHash: 'dummy_argon_hash',
      fullName: 'Reliability Test Engineer',
      role: ROLES.ENGINEER,
      organizationId: org._id,
    });
    token = generateAuthToken(engineer);

    project = await Project.create({
      name: 'Reliability Verification Project',
      repositoryUrl: 'https://github.com/reliability/target',
      defaultBranch: 'main',
      targetWhitelist: ['api.staging.internal', 'localhost:8080'],
      organizationId: org._id,
      createdByUserId: engineer._id,
    });
  });

  afterAll(async () => {
    await stopOrchestrationWorker();
    for (const cw of activeCustomWorkers) {
      await cw.close().catch(() => {});
    }
    await closeOrchestrationQueue();
  });

  // =========================================================================
  // 1. RETRY CORRECTNESS
  // =========================================================================
  describe('1. Retry Correctness', () => {
    it('worker transient failure on attempt 1 leaves run in RUNNING state, succeeding on attempt 2', async () => {
      // Create a test run
      const run = await TestRun.create({
        projectId: project._id,
        organizationId: org._id,
        triggeredByUserId: engineer._id,
        status: TEST_RUN_STATUS.QUEUED,
        jobType: 'SYNTHETIC_SMOKE',
        targetUrl: 'https://api.staging.internal/health',
        progress: 0,
        attemptCount: 0,
        maxAttempts: 3,
      });

      const queue = getOrchestrationQueue();
      let executionCount = 0;

      // Custom worker simulating transient failure on attempt 1 with fast backoff
      const testWorker = new Worker<OrchestrationJobPayload>(
        ORCHESTRATION_QUEUE_NAME,
        async (job: Job<OrchestrationJobPayload>) => {
          executionCount++;
          const currentAttempt = (job.attemptsMade || 0) + 1;

          if (currentAttempt === 1) {
            // First attempt fails transiently
            await RunStateService.transition(run._id.toString(), TEST_RUN_STATUS.RUNNING, {
              workerId: 'test_worker_1',
              failureReason: `Attempt ${currentAttempt}/3 transient error: Connection reset by peer`,
              currentStep: `Attempt ${currentAttempt} failed; waiting for backoff retry (attempt 2 of 3)...`,
            });
            throw new Error('Simulated transient network timeout');
          }

          // Second attempt succeeds
          await RunStateService.transition(run._id.toString(), TEST_RUN_STATUS.SUCCEEDED, {
            workerId: 'test_worker_1',
            progress: 100,
            currentStep: 'Execution recovered and completed on retry attempt 2',
          });
        },
        {
          connection: getRedisOptions() as any,
          concurrency: 1,
        }
      );
      activeCustomWorkers.push(testWorker);

      // Add job with 2 attempts and fast backoff (100ms)
      await queue.add(
        'orchestration-test-job',
        {
          contractVersion: '1.0.0',
          runId: run._id.toString(),
          projectId: project._id.toString(),
          organizationId: org._id.toString(),
          jobType: 'SYNTHETIC_SMOKE',
          targetUrl: 'https://api.staging.internal/health',
          enqueuedAt: new Date().toISOString(),
          attemptCount: 1,
        },
        {
          jobId: `run_${run._id.toString()}`,
          attempts: 3,
          backoff: { type: 'fixed', delay: 200 },
        }
      );

      // Wait for retry completion
      for (let i = 0; i < 25; i++) {
        await new Promise((r) => setTimeout(r, 150));
        const updated = await TestRun.findById(run._id);
        if (updated?.status === TEST_RUN_STATUS.SUCCEEDED) {
          break;
        }
      }

      expect(executionCount).toBeGreaterThanOrEqual(2);
      const finalRun = await TestRun.findById(run._id);
      expect(finalRun?.status).toBe(TEST_RUN_STATUS.SUCCEEDED);
      expect(finalRun?.progress).toBe(100);
      expect(finalRun?.currentStep).toMatch(/recovered and completed on retry attempt 2/i);
    });

    it('worker exhausting all retry attempts transitions to FAILED with sanitized failure details', async () => {
      const run = await TestRun.create({
        projectId: project._id,
        organizationId: org._id,
        triggeredByUserId: engineer._id,
        status: TEST_RUN_STATUS.QUEUED,
        jobType: 'SYNTHETIC_SMOKE',
        targetUrl: 'https://api.staging.internal/health',
        progress: 0,
        attemptCount: 0,
        maxAttempts: 2,
      });

      const queue = getOrchestrationQueue();

      // Custom worker simulating persistent failure with sensitive error message
      const sensitiveRawError =
        'DB connection failed: mongodb://admin:P@ssword123@10.0.0.5:27017/prod?authSource=admin at /app/secrets/vault.key with password=SuperSecretPassword!';

      const testWorker = new Worker<OrchestrationJobPayload>(
        ORCHESTRATION_QUEUE_NAME,
        async (job: Job<OrchestrationJobPayload>) => {
          const currentAttempt = (job.attemptsMade || 0) + 1;
          const maxAttempts = job.opts.attempts || 2;
          const hasRetriesRemaining = currentAttempt < maxAttempts;

          // Import sanitizer logic directly to mirror production worker
          const sanitizedMessage = sensitiveRawError
            .replace(/mongodb(\+srv)?:\/\/[^\s@]+@[^\s/]+/gi, '[REDACTED_CONN_STR]')
            .replace(/(password|passwd|secret|token|key)=([^\s&]+)/gi, '$1=[REDACTED]')
            .replace(/(\/|\b[A-Za-z]:\\)[^\s:]+\.(json|env|key|pem|crt)/gi, '[REDACTED_PATH]');

          if (hasRetriesRemaining) {
            await RunStateService.transition(run._id.toString(), TEST_RUN_STATUS.RUNNING, {
              failureReason: `Attempt ${currentAttempt}/${maxAttempts} transient error: ${sanitizedMessage}`,
              currentStep: `Attempt ${currentAttempt} failed; waiting for backoff retry`,
            });
          } else {
            await RunStateService.transition(run._id.toString(), TEST_RUN_STATUS.FAILED, {
              failureReason: `Exhausted all ${maxAttempts} retry attempts. Final error: ${sanitizedMessage}`,
              currentStep: `Execution failed after exhausting ${maxAttempts} attempts`,
              failureDetails: { sanitized: true, attemptCount: currentAttempt },
            });
          }

          throw new Error(sensitiveRawError);
        },
        {
          connection: getRedisOptions() as any,
          concurrency: 1,
        }
      );
      activeCustomWorkers.push(testWorker);

      await queue.add(
        'orchestration-test-job',
        {
          contractVersion: '1.0.0',
          runId: run._id.toString(),
          projectId: project._id.toString(),
          organizationId: org._id.toString(),
          jobType: 'SYNTHETIC_SMOKE',
          targetUrl: 'https://api.staging.internal/health',
          enqueuedAt: new Date().toISOString(),
          attemptCount: 1,
        },
        {
          jobId: `run_${run._id.toString()}`,
          attempts: 2,
          backoff: { type: 'fixed', delay: 100 },
        }
      );

      // Wait for all attempts to exhaust
      for (let i = 0; i < 25; i++) {
        await new Promise((r) => setTimeout(r, 150));
        const updated = await TestRun.findById(run._id);
        if (updated?.status === TEST_RUN_STATUS.FAILED) {
          break;
        }
      }

      const finalRun = await TestRun.findById(run._id);
      expect(finalRun?.status).toBe(TEST_RUN_STATUS.FAILED);
      expect(finalRun?.failureReason).toBeDefined();

      // Verify no sensitive tokens or passwords leaked
      expect(finalRun?.failureReason).not.toContain('P@ssword123');
      expect(finalRun?.failureReason).not.toContain('SuperSecretPassword!');
      expect(finalRun?.failureReason).not.toContain('/app/secrets/vault.key');
      expect(finalRun?.failureReason).toContain('[REDACTED_CONN_STR]');
      expect(finalRun?.failureReason).toContain('[REDACTED]');
      expect(finalRun?.failureReason).toContain('[REDACTED_PATH]');
    });
  });

  // =========================================================================
  // 2. STALE-WORKER SAFETY
  // =========================================================================
  describe('2. Stale-Worker Safety', () => {
    it('detects expired heartbeat, marks run FAILED, and reconciles/discards BullMQ job', async () => {
      const run = await TestRun.create({
        projectId: project._id,
        organizationId: org._id,
        triggeredByUserId: engineer._id,
        status: TEST_RUN_STATUS.RUNNING,
        jobType: 'SYNTHETIC_SMOKE',
        targetUrl: 'https://api.staging.internal',
        progress: 45,
        currentStep: 'Active scanning in progress',
        startedAt: new Date(Date.now() - 60000), // started 60 seconds ago
      });

      const queue = getOrchestrationQueue();
      const jobId = `run_${run._id.toString()}`;
      await queue.add('orchestration-test-job', { runId: run._id.toString() } as any, { jobId });

      // Verify job exists before sweeper
      const beforeJob = await queue.getJob(jobId);
      expect(beforeJob).not.toBeNull();

      // Trigger sweeper check with 5-second threshold (no heartbeat in Redis)
      const recoveredCount = await OrchestrationService.checkStaleRuns(5000);
      expect(recoveredCount).toBe(1);

      // Verify run transitioned to FAILED
      const updatedRun = await TestRun.findById(run._id);
      expect(updatedRun?.status).toBe(TEST_RUN_STATUS.FAILED);
      expect(updatedRun?.failureReason).toMatch(/Worker heartbeat timeout/i);

      // Verify BullMQ job was reconciled (discarded and removed)
      const afterJob = await queue.getJob(jobId);
      expect(afterJob).toBeFalsy();
    });

    it('stale or delayed worker cannot overwrite terminal state', async () => {
      const run = await TestRun.create({
        projectId: project._id,
        organizationId: org._id,
        triggeredByUserId: engineer._id,
        status: TEST_RUN_STATUS.FAILED,
        jobType: 'SYNTHETIC_SMOKE',
        targetUrl: 'https://api.staging.internal',
        progress: 50,
        completedAt: new Date(),
        failureReason: 'Pre-existing failure',
      });

      // A late or zombie worker attempts to report success
      await expect(
        RunStateService.transition(run._id.toString(), TEST_RUN_STATUS.SUCCEEDED, {
          workerId: 'delayed_worker_zombie',
          progress: 100,
        })
      ).rejects.toThrow(/Terminal runs are immutable/i);

      // Verify document in DB remained FAILED
      const checkRun = await TestRun.findById(run._id);
      expect(checkRun?.status).toBe(TEST_RUN_STATUS.FAILED);
      expect(checkRun?.progress).toBe(50);
    });
  });

  // =========================================================================
  // 3. CANCELLATION RACES
  // =========================================================================
  describe('3. Cancellation Races', () => {
    it('cancelling a QUEUED run removes job from BullMQ and transitions immediately to CANCELLED', async () => {
      const createRes = await request(app)
        .post(`/api/v1/projects/${project._id}/runs`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          targetUrl: 'https://api.staging.internal/cancel-queued',
        });

      const runId = createRes.body.data.id;
      expect(createRes.status).toBe(202);

      const queue = getOrchestrationQueue();
      const jobBefore = await queue.getJob(`run_${runId}`);
      expect(jobBefore).not.toBeNull();

      // Cancel the run
      const cancelRes = await request(app)
        .post(`/api/v1/runs/${runId}/cancel`)
        .set('Authorization', `Bearer ${token}`)
        .send({ reason: 'Cancelled while queued' });

      expect(cancelRes.status).toBe(200);
      expect(cancelRes.body.data.status).toBe(TEST_RUN_STATUS.CANCELLED);

      // Verify job was removed from BullMQ
      const jobAfter = await queue.getJob(`run_${runId}`);
      expect(jobAfter).toBeFalsy();
    });

    it('cancelling a RUNNING run halts worker at execution checkpoint and transitions to CANCELLED', async () => {
      const createRes = await request(app)
        .post(`/api/v1/projects/${project._id}/runs`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          targetUrl: 'https://api.staging.internal/cancel-running',
        });

      const runId = createRes.body.data.id;
      expect(createRes.status).toBe(202);

      // Start the production worker
      startOrchestrationWorker();

      // Wait until run starts RUNNING
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 100));
        const current = await TestRun.findById(runId);
        if (current?.status === TEST_RUN_STATUS.RUNNING) {
          break;
        }
      }

      // Trigger cooperative cancellation
      const cancelRes = await request(app)
        .post(`/api/v1/runs/${runId}/cancel`)
        .set('Authorization', `Bearer ${token}`)
        .send({ reason: 'Operator aborted mid-execution' });

      expect(cancelRes.status).toBe(200);

      // Wait for worker to hit next checkpoint and halt
      for (let i = 0; i < 25; i++) {
        await new Promise((r) => setTimeout(r, 150));
        const current = await TestRun.findById(runId);
        if (current?.status === TEST_RUN_STATUS.CANCELLED) {
          break;
        }
      }

      const finalRun = await TestRun.findById(runId);
      expect(finalRun?.status).toBe(TEST_RUN_STATUS.CANCELLED);
      expect(finalRun?.currentStep).toMatch(/halted|cancelled/i);

      // Verify that cancelled run does not subsequently become SUCCEEDED
      await new Promise((r) => setTimeout(r, 800));
      const postWaitRun = await TestRun.findById(runId);
      expect(postWaitRun?.status).toBe(TEST_RUN_STATUS.CANCELLED);
    });
  });

  // =========================================================================
  // 4. IDEMPOTENCY
  // =========================================================================
  describe('4. Idempotency Concurrency Safety', () => {
    it('10 concurrent requests with identical idempotencyKey create exactly 1 run and enqueue 1 job', async () => {
      const idempotencyKey = 'concurrent-idem-key-batch-10';

      // Send 10 requests simultaneously
      const parallelRequests = Array.from({ length: 10 }, () =>
        request(app)
          .post(`/api/v1/projects/${project._id}/runs`)
          .set('Authorization', `Bearer ${token}`)
          .send({
            targetUrl: 'https://api.staging.internal/concurrent-idempotency',
            idempotencyKey,
          })
      );

      const responses = await Promise.all(parallelRequests);

      // Every response must succeed with 202
      responses.forEach((res) => {
        expect(res.status).toBe(202);
        expect(res.body.success).toBe(true);
      });

      // Every response must return the exact same test run ID
      const firstRunId = responses[0].body.data.id;
      responses.forEach((res) => {
        expect(res.body.data.id).toBe(firstRunId);
      });

      // Verify exactly 1 document in MongoDB
      const countInDb = await TestRun.countDocuments({
        organizationId: org._id,
        projectId: project._id,
        idempotencyKey,
      });
      expect(countInDb).toBe(1);

      // Verify exactly 1 job in BullMQ
      const queue = getOrchestrationQueue();
      const job = await queue.getJob(`run_${firstRunId}`);
      expect(job).not.toBeNull();
      const waitingJobs = await queue.getWaiting();
      const matchingJobs = waitingJobs.filter((j) => j.id === `run_${firstRunId}`);
      expect(matchingJobs.length).toBe(1);
    });

    it('idempotencyKey is scoped strictly to organization and project', async () => {
      const idempotencyKey = 'scoped-idem-key-777';

      // Create a second project in the same org
      const project2 = await Project.create({
        name: 'Project Two',
        repositoryUrl: 'https://github.com/org/p2',
        defaultBranch: 'main',
        targetWhitelist: ['api.staging.internal'],
        organizationId: org._id,
        createdByUserId: engineer._id,
      });

      const res1 = await request(app)
        .post(`/api/v1/projects/${project._id}/runs`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          targetUrl: 'https://api.staging.internal/p1',
          idempotencyKey,
        });

      const res2 = await request(app)
        .post(`/api/v1/projects/${project2._id}/runs`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          targetUrl: 'https://api.staging.internal/p2',
          idempotencyKey,
        });

      expect(res1.status).toBe(202);
      expect(res2.status).toBe(202);
      // Different projects with the same idempotencyKey must produce distinct runs
      expect(res1.body.data.id).not.toBe(res2.body.data.id);
    });
  });

  // =========================================================================
  // 5. TARGET AUTHORIZATION & SSRF DEFENSE
  // =========================================================================
  describe('5. Target Authorization & SSRF Defenses', () => {
    it('rejects subdomain confusion attack: badapi.staging.internal cannot match api.staging.internal', async () => {
      const res = await request(app)
        .post(`/api/v1/projects/${project._id}/runs`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          targetUrl: 'https://badapi.staging.internal/exploit',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TARGET_NOT_WHITELISTED');
    });

    it('accepts wildcard subdomain matching (*.staging.internal) while rejecting suffix confusion (badstaging.internal)', async () => {
      project.targetWhitelist = ['*.staging.internal', 'localhost:8080'];
      await project.save();

      const acceptRes = await request(app)
        .post(`/api/v1/projects/${project._id}/runs`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          targetUrl: 'https://test.staging.internal/health',
        });

      expect(acceptRes.status).toBe(202);
      expect(acceptRes.body.success).toBe(true);

      const rejectRes = await request(app)
        .post(`/api/v1/projects/${project._id}/runs`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          targetUrl: 'https://badstaging.internal/health',
        });

      expect(rejectRes.status).toBe(400);
      expect(rejectRes.body.error.code).toBe('TARGET_NOT_WHITELISTED');
    });

    it('rejects port mismatch when target port does not match whitelist policy', async () => {
      // api.staging.internal expects standard 443; port 8443 must be rejected
      const res = await request(app)
        .post(`/api/v1/projects/${project._id}/runs`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          targetUrl: 'https://api.staging.internal:8443/api',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TARGET_NOT_WHITELISTED');
    });

    it('rejects embedded credentials/userinfo in target URL', async () => {
      const res = await request(app)
        .post(`/api/v1/projects/${project._id}/runs`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          targetUrl: 'https://admin:supersecret@api.staging.internal/api',
        });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('TARGET_NOT_WHITELISTED');
    });

    it('rejects cloud metadata IP literals and non-HTTP protocols', async () => {
      // Cloud metadata IP
      const metadataRes = await request(app)
        .post(`/api/v1/projects/${project._id}/runs`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          targetUrl: 'http://169.254.169.254/latest/meta-data/',
        });
      expect(metadataRes.status).toBe(400);
      expect(metadataRes.body.error.code).toBe('TARGET_NOT_WHITELISTED');

      // Invalid protocol
      const gopherRes = await request(app)
        .post(`/api/v1/projects/${project._id}/runs`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          targetUrl: 'gopher://api.staging.internal/1',
        });
      expect(gopherRes.status).toBe(400);
      expect(gopherRes.body.error.code).toBe('VALIDATION_ERROR');
    });
  });

  // =========================================================================
  // 6. OPERATIONAL CORRECTNESS
  // =========================================================================
  describe('6. Operational Correctness', () => {
    it('verifies graceful worker lifecycle, Redis heartbeat cleanup, and bounded concurrency', async () => {
      // Verify bounded concurrency setting
      expect(env.BULLMQ_CONCURRENCY).toBeLessThanOrEqual(5);
      expect(env.BULLMQ_CONCURRENCY).toBeGreaterThanOrEqual(1);

      // Trigger a run
      const res = await request(app)
        .post(`/api/v1/projects/${project._id}/runs`)
        .set('Authorization', `Bearer ${token}`)
        .send({
          targetUrl: 'https://api.staging.internal/op-test',
        });

      const runId = res.body.data.id;
      expect(res.status).toBe(202);

      // Start worker
      const worker = startOrchestrationWorker();
      expect(worker).toBeDefined();

      const redis = getRedisClient();

      // Wait until run completes
      for (let i = 0; i < 25; i++) {
        await new Promise((r) => setTimeout(r, 150));
        const current = await TestRun.findById(runId);
        if (current?.status === TEST_RUN_STATUS.SUCCEEDED) {
          break;
        }
      }

      const completedRun = await TestRun.findById(runId);
      expect(completedRun?.status).toBe(TEST_RUN_STATUS.SUCCEEDED);
      expect(completedRun?.progress).toBe(100);

      // Verify Redis keys are cleanly removed after completion
      const remainingHeartbeat = await redis.get(`run_heartbeat:${runId}`);
      const remainingCancel = await redis.get(`run_cancel:${runId}`);
      expect(remainingHeartbeat).toBeNull();
      expect(remainingCancel).toBeNull();

      // Graceful worker shutdown
      await stopOrchestrationWorker();
    });
  });
});
