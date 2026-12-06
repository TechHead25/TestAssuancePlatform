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
import { getRedisClient } from '../src/db/redis.js';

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

describe('Test-Run Lifecycle & BullMQ Orchestration Integration Tests', () => {
  let org: any;
  let engineer: any;
  let token: string;
  let project: any;

  beforeEach(async () => {
    await stopOrchestrationWorker();
    const queue = getOrchestrationQueue();
    await queue.obliterate({ force: true });

    const redis = getRedisClient();
    await redis.flushdb();

    await TestRun.deleteMany({});
    await Project.deleteMany({});
    await User.deleteMany({});
    await Organization.deleteMany({});

    org = await Organization.create({ name: 'Orchestration Org', slug: 'orch-org' });
    engineer = await User.create({
      email: 'engineer@orch.test',
      passwordHash: 'dummy_hash',
      fullName: 'Orchestrator Engineer',
      role: ROLES.ENGINEER,
      organizationId: org._id,
    });
    token = generateAuthToken(engineer);

    project = await Project.create({
      name: 'Orchestration Verification Project',
      repositoryUrl: 'https://github.com/orch/repo',
      defaultBranch: 'main',
      targetWhitelist: ['api.staging.internal', 'localhost:8080'],
      organizationId: org._id,
      createdByUserId: engineer._id,
    });
  });

  afterAll(async () => {
    await stopOrchestrationWorker();
    await closeOrchestrationQueue();
  });

  it('triggers test run with whitelisted target: returns 202 and persists QUEUED run', async () => {
    const res = await request(app)
      .post(`/api/v1/projects/${project._id}/runs`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        targetUrl: 'https://api.staging.internal/health',
        targetBranch: 'main',
      });

    expect(res.status).toBe(202);
    expect(res.body.success).toBe(true);
    expect(res.body.data.status).toBe(TEST_RUN_STATUS.QUEUED);
    expect(res.body.data.progress).toBe(0);
    expect(res.body.data.targetUrl).toBe('https://api.staging.internal/health');

    // Confirm persisted in database
    const savedRun = await TestRun.findById(res.body.data.id);
    expect(savedRun).not.toBeNull();
    expect(savedRun?.status).toBe(TEST_RUN_STATUS.QUEUED);
  });

  it('rejects target URL that is not whitelisted with HTTP 400 (SSRF Protection)', async () => {
    const res = await request(app)
      .post(`/api/v1/projects/${project._id}/runs`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        targetUrl: 'https://evil.external.com/exploit',
      });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('TARGET_NOT_WHITELISTED');
  });

  it('enforces idempotency key to prevent duplicate test run triggers', async () => {
    const idempotencyKey = 'idem-unique-key-999';

    const res1 = await request(app)
      .post(`/api/v1/projects/${project._id}/runs`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        targetUrl: 'https://api.staging.internal/test',
        idempotencyKey,
      });

    expect(res1.status).toBe(202);
    const runId1 = res1.body.data.id;

    // Resubmit identical request
    const res2 = await request(app)
      .post(`/api/v1/projects/${project._id}/runs`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        targetUrl: 'https://api.staging.internal/test',
        idempotencyKey,
      });

    expect(res2.status).toBe(202);
    expect(res2.body.data.id).toBe(runId1);

    // Verify only 1 run was created
    const count = await TestRun.countDocuments({ idempotencyKey });
    expect(count).toBe(1);
  });

  it('enforces state transition guards and rejects terminal state mutations', async () => {
    const run = await TestRun.create({
      projectId: project._id,
      organizationId: org._id,
      triggeredByUserId: engineer._id,
      status: TEST_RUN_STATUS.QUEUED,
      targetUrl: 'https://api.staging.internal',
      progress: 0,
      attemptCount: 1,
    });

    // Valid: QUEUED -> RUNNING
    const runningRun = await RunStateService.transition(run._id.toString(), TEST_RUN_STATUS.RUNNING, {
      progress: 25,
      currentStep: 'Step 1',
    });
    expect(runningRun.status).toBe(TEST_RUN_STATUS.RUNNING);
    expect(runningRun.startedAt).toBeDefined();

    // Invalid: RUNNING -> QUEUED is prohibited
    await expect(
      RunStateService.transition(run._id.toString(), TEST_RUN_STATUS.QUEUED)
    ).rejects.toThrow(/prohibited/i);

    // Valid: RUNNING -> SUCCEEDED
    const succeededRun = await RunStateService.transition(run._id.toString(), TEST_RUN_STATUS.SUCCEEDED, {
      progress: 100,
    });
    expect(succeededRun.status).toBe(TEST_RUN_STATUS.SUCCEEDED);
    expect(succeededRun.completedAt).toBeDefined();

    // Terminal: Cannot mutate SUCCEEDED run
    await expect(
      RunStateService.transition(run._id.toString(), TEST_RUN_STATUS.RUNNING)
    ).rejects.toThrow(/immutable/i);
  });

  it('cooperatively cancels a QUEUED test run immediately', async () => {
    const res = await request(app)
      .post(`/api/v1/projects/${project._id}/runs`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        targetUrl: 'https://api.staging.internal/cancel-test',
      });

    const runId = res.body.data.id;

    // Cancel test run
    const cancelRes = await request(app)
      .post(`/api/v1/runs/${runId}/cancel`)
      .set('Authorization', `Bearer ${token}`)
      .send({ reason: 'Operator requested abort' });

    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe(TEST_RUN_STATUS.CANCELLED);

    // Attempting to cancel already cancelled run returns 400
    const secondCancelRes = await request(app)
      .post(`/api/v1/runs/${runId}/cancel`)
      .set('Authorization', `Bearer ${token}`);

    expect(secondCancelRes.status).toBe(400);
    expect(secondCancelRes.body.error.code).toBe('RUN_ALREADY_TERMINAL');
  });

  it('detects stale RUNNING test runs with missing worker heartbeats and marks them FAILED', async () => {
    // Create a mock run in RUNNING state started 1 minute ago without heartbeat
    const staleRun = await TestRun.create({
      projectId: project._id,
      organizationId: org._id,
      triggeredByUserId: engineer._id,
      status: TEST_RUN_STATUS.RUNNING,
      targetUrl: 'https://api.staging.internal',
      progress: 40,
      currentStep: 'Orphaned step',
      startedAt: new Date(Date.now() - 60000), // 60s ago
    });

    const recoveredCount = await OrchestrationService.checkStaleRuns(5000); // 5s threshold
    expect(recoveredCount).toBe(1);

    const updated = await TestRun.findById(staleRun._id);
    expect(updated?.status).toBe(TEST_RUN_STATUS.FAILED);
    expect(updated?.failureReason).toMatch(/heartbeat timeout/i);
  });

  it('processes orchestration test run end-to-end via BullMQ worker to SUCCEEDED', async () => {
    const res = await request(app)
      .post(`/api/v1/projects/${project._id}/runs`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        targetUrl: 'https://api.staging.internal/worker-test',
      });

    const runId = res.body.data.id;
    expect(res.status).toBe(202);

    // Start worker to consume the queued job
    startOrchestrationWorker();

    // Poll until run reaches SUCCEEDED
    let finalStatus = TEST_RUN_STATUS.QUEUED;
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 200));
      const getRes = await request(app)
        .get(`/api/v1/runs/${runId}`)
        .set('Authorization', `Bearer ${token}`);

      finalStatus = getRes.body.data.status;
      if (finalStatus === TEST_RUN_STATUS.SUCCEEDED) {
        expect(getRes.body.data.progress).toBe(100);
        expect(getRes.body.data.currentStep).toMatch(/completed|executed successfully/i);
        break;
      }
    }

    expect(finalStatus).toBe(TEST_RUN_STATUS.SUCCEEDED);
  });
});
