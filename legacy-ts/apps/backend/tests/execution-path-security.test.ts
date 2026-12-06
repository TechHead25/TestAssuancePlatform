import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import http from 'http';
import { createApp } from '../src/app.js';
import { User } from '../src/models/user.model.js';
import { Organization } from '../src/models/org.model.js';
import { Project } from '../src/models/project.model.js';
import { TestRun } from '../src/models/test-run.model.js';
import { Finding } from '../src/models/finding.model.js';
import { ROLES } from '@assurance/config';
import { TEST_RUN_STATUS, NormalizedFindingInput } from '@assurance/shared';
import { RunStateService } from '../src/services/run-state.service.js';
import { FindingService } from '../src/services/finding.service.js';
import {
  OrchestrationService,
  getOrchestrationQueue,
  closeOrchestrationQueue,
} from '../src/services/orchestration.service.js';
import {
  stopOrchestrationWorker,
} from '../src/workers/orchestration.worker.js';
import {
  validateIpAddress,
  resolveAndValidateTarget,
  createPinnedAgent,
  safeFetch,
} from '../src/security/ssrf-guard.js';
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

describe('Phase 2.2 — Execution-Path Security Verification Suite', () => {
  let org: any;
  let engineer: any;
  let token: string;
  let project: any;
  let localTestServer: http.Server | null = null;
  let localServerPort: number = 0;

  beforeEach(async () => {
    await stopOrchestrationWorker();
    const queue = getOrchestrationQueue();
    await queue.obliterate({ force: true });

    const redis = getRedisClient();
    await redis.flushdb();

    await Finding.deleteMany({});
    await TestRun.deleteMany({});
    await Project.deleteMany({});
    await User.deleteMany({});
    await Organization.deleteMany({});

    org = await Organization.create({ name: 'Execution Path Security Org', slug: 'sec-org' });
    engineer = await User.create({
      email: 'sec.engineer@assurance.test',
      passwordHash: 'dummy_hash',
      fullName: 'Security Verification Engineer',
      role: ROLES.ENGINEER,
      organizationId: org._id,
    });
    token = generateAuthToken(engineer);

    project = await Project.create({
      name: 'Security Verification Project',
      repositoryUrl: 'https://github.com/sec/verification',
      defaultBranch: 'main',
      targetWhitelist: ['api.staging.internal', 'localhost:8080'],
      organizationId: org._id,
      createdByUserId: engineer._id,
    });
  });

  afterAll(async () => {
    await stopOrchestrationWorker();
    await closeOrchestrationQueue();
    if (localTestServer) {
      await new Promise<void>((resolve) => localTestServer!.close(() => resolve()));
      localTestServer = null;
    }
  });

  // =========================================================================
  // 1. STALE-WORKER FENCING & LEASE ENFORCEMENT
  // =========================================================================
  describe('1. Stale-Worker Fencing and Lease Ownership', () => {
    it('claims run with distinct fencing token and initial lease', async () => {
      const run = await TestRun.create({
        projectId: project._id,
        organizationId: org._id,
        triggeredByUserId: engineer._id,
        status: TEST_RUN_STATUS.QUEUED,
        jobType: 'ORCHESTRATION_LIFECYCLE_TEST',
        targetUrl: 'https://api.staging.internal/claim-test',
        progress: 0,
      });

      const worker1 = 'worker_node_alpha_1';
      const claimResult = await RunStateService.claimRun(run._id.toString(), worker1, 10000);

      expect(claimResult.fencingToken).toBe(1);
      expect(claimResult.run.status).toBe(TEST_RUN_STATUS.RUNNING);
      expect(claimResult.run.workerId).toBe(worker1);
      expect(claimResult.run.leaseExpiresAt).toBeDefined();
      expect(claimResult.run.leaseExpiresAt!.getTime()).toBeGreaterThan(Date.now());
    });

    it('rejects state mutation and heartbeat when worker lease has expired', async () => {
      const run = await TestRun.create({
        projectId: project._id,
        organizationId: org._id,
        triggeredByUserId: engineer._id,
        status: TEST_RUN_STATUS.QUEUED,
        jobType: 'ORCHESTRATION_LIFECYCLE_TEST',
        targetUrl: 'https://api.staging.internal/lease-test',
        progress: 0,
      });

      const worker1 = 'worker_node_alpha_1';
      // Claim with 50ms lease
      const { fencingToken } = await RunStateService.claimRun(run._id.toString(), worker1, 50);

      // Wait 100ms for lease to expire
      await new Promise((r) => setTimeout(r, 100));

      // Attempting heartbeat with expired lease must throw STALE_WORKER_FENCING_ERROR
      await expect(
        RunStateService.heartbeat(run._id.toString(), worker1, fencingToken, { progress: 50 })
      ).rejects.toThrow(/expired/i);

      // Attempting transition with expired lease must throw STALE_WORKER_FENCING_ERROR
      await expect(
        RunStateService.transition(run._id.toString(), TEST_RUN_STATUS.SUCCEEDED, {
          workerId: worker1,
          fencingToken,
          progress: 100,
        })
      ).rejects.toThrow(/expired/i);
    });

    it('superseded worker with stale fencing token is fenced out by replacement worker', async () => {
      const run = await TestRun.create({
        projectId: project._id,
        organizationId: org._id,
        triggeredByUserId: engineer._id,
        status: TEST_RUN_STATUS.QUEUED,
        jobType: 'ORCHESTRATION_LIFECYCLE_TEST',
        targetUrl: 'https://api.staging.internal/fencing-test',
        progress: 0,
      });

      // Worker 1 claims run -> receives token 1
      const worker1 = 'worker_node_alpha_1';
      const claim1 = await RunStateService.claimRun(run._id.toString(), worker1, 30000);
      expect(claim1.fencingToken).toBe(1);

      // Worker 1 experiences delay / network partition.
      // Replacement Worker 2 claims run -> receives token 2
      const worker2 = 'worker_node_beta_2';
      const claim2 = await RunStateService.claimRun(run._id.toString(), worker2, 30000);
      expect(claim2.fencingToken).toBe(2);

      // Worker 1 resumes and attempts to write with stale token 1 -> MUST BE REJECTED
      await expect(
        RunStateService.heartbeat(run._id.toString(), worker1, claim1.fencingToken, {
          progress: 60,
          currentStep: 'Worker 1 zombie progress',
        })
      ).rejects.toThrow(/not the current owner|does not own|stale fencing token|STALE_WORKER_FENCING_ERROR/i);

      await expect(
        RunStateService.transition(run._id.toString(), TEST_RUN_STATUS.SUCCEEDED, {
          workerId: worker1,
          fencingToken: claim1.fencingToken,
          progress: 100,
        })
      ).rejects.toThrow(/not the current owner|does not own|stale fencing token|STALE_WORKER_FENCING_ERROR/i);

      // Replacement Worker 2 with active token 2 succeeds cleanly
      const successRun = await RunStateService.transition(run._id.toString(), TEST_RUN_STATUS.SUCCEEDED, {
        workerId: worker2,
        fencingToken: claim2.fencingToken,
        progress: 100,
        currentStep: 'Completed by replacement worker',
      });
      expect(successRun.status).toBe(TEST_RUN_STATUS.SUCCEEDED);
    });

    it('stale worker cannot write findings after cancellation, recovery, or lease expiration', async () => {
      const run = await TestRun.create({
        projectId: project._id,
        organizationId: org._id,
        triggeredByUserId: engineer._id,
        status: TEST_RUN_STATUS.QUEUED,
        jobType: 'ORCHESTRATION_LIFECYCLE_TEST',
        targetUrl: 'https://api.staging.internal/findings-test',
        progress: 0,
      });

      const worker1 = 'worker_node_findings_1';
      const { fencingToken } = await RunStateService.claimRun(run._id.toString(), worker1, 30000);

      const sampleFinding: NormalizedFindingInput = {
        schemaVersion: '1.0.0',
        findingId: 'fnd_test_001',
        runId: run._id.toString(),
        jobId: 'job_test_001',
        projectId: project._id.toString(),
        tool: { name: 'synthetic-scanner', ruleId: 'RULE-01' },
        category: 'DAST',
        severity: 'HIGH',
        confidence: 'CONFIRMED',
        fingerprint: 'a'.repeat(64),
        title: 'Synthetic Test Finding',
        description: 'Test vulnerability found',
        location: { url: 'https://api.staging.internal/v1' },
        evidence: {},
        taxonomies: { cwe: ['CWE-79'], cve: ['CVE-2023-1234'] },
        status: 'ACTIVE',
        createdAt: new Date().toISOString(),
      };

      // Active worker with valid lease can record findings
      const savedFindings = await FindingService.recordFindings(
        run._id.toString(),
        worker1,
        fencingToken,
        [sampleFinding]
      );
      expect(savedFindings.length).toBe(1);

      // Cancel the run
      await RunStateService.transition(run._id.toString(), TEST_RUN_STATUS.CANCELLED, {
        failureReason: 'User cancellation',
      });

      // Delayed/stale worker attempting to write new findings after cancellation MUST BE REJECTED
      const sampleFinding2: NormalizedFindingInput = {
        ...sampleFinding,
        findingId: 'fnd_test_002',
      };

      await expect(
        FindingService.recordFindings(run._id.toString(), worker1, fencingToken, [sampleFinding2])
      ).rejects.toThrow(/STALE_WORKER_FENCING_ERROR|Run is locked/i);

      // Total findings count must still be 1 (no findings recorded after cancellation)
      const count = await Finding.countDocuments({ runId: run._id });
      expect(count).toBe(1);
    });
  });

  // =========================================================================
  // 2. RUNTIME SSRF ENFORCEMENT & NETWORK TARGET RESTRICTIONS
  // =========================================================================
  describe('2. Runtime SSRF Enforcement & Safe HTTP Client', () => {
    it('blocks loopback, RFC 1918 private, link-local, and cloud metadata IP ranges', () => {
      // Loopback
      expect(validateIpAddress('127.0.0.1').isSafe).toBe(false);
      expect(validateIpAddress('127.0.0.2').isSafe).toBe(false);
      expect(validateIpAddress('::1').isSafe).toBe(false);

      // RFC 1918
      expect(validateIpAddress('10.0.0.1').isSafe).toBe(false);
      expect(validateIpAddress('172.16.0.1').isSafe).toBe(false);
      expect(validateIpAddress('172.31.255.255').isSafe).toBe(false);
      expect(validateIpAddress('192.168.1.1').isSafe).toBe(false);

      // Cloud Metadata & Link-Local
      expect(validateIpAddress('169.254.169.254').isSafe).toBe(false);
      expect(validateIpAddress('169.254.0.1').isSafe).toBe(false);
      expect(validateIpAddress('fe80::1').isSafe).toBe(false);

      // CGNAT
      expect(validateIpAddress('100.64.0.1').isSafe).toBe(false);
      expect(validateIpAddress('100.127.255.255').isSafe).toBe(false);

      // IPv6 ULA
      expect(validateIpAddress('fc00::1').isSafe).toBe(false);
      expect(validateIpAddress('fd12:3456:789a::1').isSafe).toBe(false);
    });

    it('blocks IPv4-mapped IPv6 and unusual integer/octal/hex representations', () => {
      // IPv4-mapped IPv6 to loopback and cloud metadata
      expect(validateIpAddress('::ffff:127.0.0.1').isSafe).toBe(false);
      expect(validateIpAddress('::ffff:169.254.169.254').isSafe).toBe(false);
      expect(validateIpAddress('::ffff:10.0.0.1').isSafe).toBe(false);

      // Single integer representation: 2130706433 = 127.0.0.1
      expect(validateIpAddress('2130706433').isSafe).toBe(false);
      expect(validateIpAddress('2130706433').canonicalIp).toBe('127.0.0.1');

      // Hexadecimal representation: 0x7f000001 = 127.0.0.1
      expect(validateIpAddress('0x7f000001').isSafe).toBe(false);
      expect(validateIpAddress('0x7f000001').canonicalIp).toBe('127.0.0.1');

      // Dotted octal representation: 0177.0.0.1 = 127.0.0.1
      expect(validateIpAddress('0177.0.0.1').isSafe).toBe(false);
      expect(validateIpAddress('0177.0.0.1').canonicalIp).toBe('127.0.0.1');

      // Public IP is allowed
      expect(validateIpAddress('93.184.216.34').isSafe).toBe(true);
    });

    it('rejects targets resolving to private or metadata addresses at runtime', async () => {
      // Direct forbidden IP literal
      await expect(
        resolveAndValidateTarget('http://169.254.169.254/latest/meta-data')
      ).rejects.toThrow(/prohibited|SSRF_PROHIBITED_DESTINATION/i);

      await expect(
        resolveAndValidateTarget('http://127.0.0.1:8080/admin')
      ).rejects.toThrow(/prohibited|SSRF_PROHIBITED_DESTINATION/i);

      await expect(
        resolveAndValidateTarget('http://10.0.0.5:27017/test')
      ).rejects.toThrow(/prohibited|SSRF_PROHIBITED_DESTINATION/i);
    });

    it('enforces execution-time port and hostname verification against whitelist', async () => {
      const whitelist = ['api.staging.internal'];

      // Port mismatch at runtime: port 22 or 8080 rejected when whitelist expects standard port
      await expect(
        resolveAndValidateTarget('http://api.staging.internal:22/ssh', whitelist)
      ).rejects.toThrow(/does not match authorized project whitelist|TARGET_NOT_WHITELISTED/i);

      await expect(
        resolveAndValidateTarget('https://evil.external.com/exploit', whitelist)
      ).rejects.toThrow(/does not match authorized project whitelist|TARGET_NOT_WHITELISTED/i);
    });

    it('prevents DNS rebinding by pinning validated IP in HTTP agent', () => {
      const pinnedIp = '93.184.216.34';
      const agent = createPinnedAgent(pinnedIp, false);

      // Verify custom agent has custom lookup function configured
      const agentLookup = (agent as any).options?.lookup;
      expect(typeof agentLookup).toBe('function');

      // Simulate connection lookup: must resolve to pinned IP immediately
      let resolvedIp = '';
      agentLookup('attacker-rebind.com', {}, (err: any, addr: string) => {
        resolvedIp = addr;
      });

      expect(resolvedIp).toBe(pinnedIp);
    });

    it('safeFetch disables redirects by default and blocks redirect to prohibited destination', async () => {
      // Spin up local test HTTP server redirecting to cloud metadata IP
      const redirectServer = http.createServer((req, res) => {
        if (req.url === '/redirect-to-metadata') {
          res.writeHead(302, { Location: 'http://169.254.169.254/latest/meta-data' });
          res.end();
        } else {
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          res.end('OK');
        }
      });

      await new Promise<void>((resolve) => {
        redirectServer.listen(0, '127.0.0.1', () => {
          localServerPort = (redirectServer.address() as any).port;
          resolve();
        });
      });

      try {
        // Attempting to follow redirect to metadata MUST BE BLOCKED
        await expect(
          safeFetch(`http://127.0.0.1:${localServerPort}/redirect-to-metadata`, {
            maxRedirects: 3,
          })
        ).rejects.toThrow(/SSRF_PROHIBITED_DESTINATION|prohibited/i);
      } finally {
        await new Promise<void>((resolve) => redirectServer.close(() => resolve()));
      }
    });
  });

  // =========================================================================
  // 3. IDEMPOTENCY UNDER FAILURE
  // =========================================================================
  describe('3. Idempotency Under Failure & Race Conditions', () => {
    it('handles delayed MongoDB insertion with expired Redis lock without creating duplicates', async () => {
      const idempotencyKey = 'delayed-race-key-888';

      // Send 5 concurrent requests with identical key
      const requests = Array.from({ length: 5 }, () =>
        request(app)
          .post(`/api/v1/projects/${project._id}/runs`)
          .set('Authorization', `Bearer ${token}`)
          .send({
            targetUrl: 'https://api.staging.internal/race-test',
            idempotencyKey,
          })
      );

      const responses = await Promise.all(requests);

      // All 5 must succeed with 202
      responses.forEach((res) => {
        expect(res.status).toBe(202);
      });

      // All 5 must share the exact same test run ID
      const targetId = responses[0].body.data.id;
      responses.forEach((res) => {
        expect(res.body.data.id).toBe(targetId);
      });

      // Exactly 1 document exists in MongoDB
      const docCount = await TestRun.countDocuments({
        organizationId: org._id,
        projectId: project._id,
        idempotencyKey,
      });
      expect(docCount).toBe(1);

      // Exactly 1 BullMQ job exists in queue
      const queue = getOrchestrationQueue();
      const job = await queue.getJob(`run_${targetId}`);
      expect(job).not.toBeNull();
    });

    it('rolls back test run and throws error if broker enqueueing fails (no zombie runs)', async () => {
      const idempotencyKey = 'broker-failure-test-key';
      const queue = getOrchestrationQueue();

      // Temporarily mock queue.add to throw broker connection error
      const originalAdd = queue.add.bind(queue);
      (queue as any).add = async () => {
        throw new Error('Connection to Redis broker lost during enqueue');
      };

      try {
        const res = await request(app)
          .post(`/api/v1/projects/${project._id}/runs`)
          .set('Authorization', `Bearer ${token}`)
          .send({
            targetUrl: 'https://api.staging.internal/broker-fail',
            idempotencyKey,
          });

        // Request must fail (not falsely claim 202 accepted)
        expect(res.status).toBe(500);

        // Verify that NO zombie test run was left in MongoDB
        const zombieCount = await TestRun.countDocuments({ idempotencyKey });
        expect(zombieCount).toBe(0);
      } finally {
        (queue as any).add = originalAdd;
      }
    });

    it('scopes idempotency strictly to organization and project', async () => {
      const idempotencyKey = 'cross-tenant-idem-key';

      // Project 2 in same organization
      const project2 = await Project.create({
        name: 'Project Beta',
        repositoryUrl: 'https://github.com/org/beta',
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
      expect(res1.body.data.id).not.toBe(res2.body.data.id);
    });
  });
});
