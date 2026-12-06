import { Queue } from 'bullmq';
import { Types } from 'mongoose';
import { getRedisClient, getRedisOptions } from '../db/redis.js';
import { Project } from '../models/project.model.js';
import { TestRun, ITestRun } from '../models/test-run.model.js';
import { AuditLog } from '../models/audit.model.js';
import { RunStateService } from './run-state.service.js';
import {
  ORCHESTRATION_QUEUE_NAME,
  WORKER_CONTRACT_VERSION,
  OrchestrationJobPayload,
  CreateTestRunSchema,
  TestRunDto,
  TEST_RUN_STATUS,
  isTerminalRunStatus,
  isTargetWhitelisted,
} from '@assurance/shared';
import {
  BadRequestError,
  NotFoundError,
} from '../errors/app-error.js';
import { logger } from '../config/logger.js';

let orchestrationQueue: Queue<OrchestrationJobPayload> | null = null;

export function getOrchestrationQueue(): Queue<OrchestrationJobPayload> {
  if (!orchestrationQueue) {
    orchestrationQueue = new Queue<OrchestrationJobPayload>(ORCHESTRATION_QUEUE_NAME, {
      connection: getRedisOptions() as any,
      defaultJobOptions: {
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 1000,
        },
        removeOnComplete: 100,
        removeOnFail: 500,
      },
    });

    orchestrationQueue.on('error', (err) => {
      logger.error({ err }, 'BullMQ Orchestration Queue error encountered');
    });
  }
  return orchestrationQueue;
}

export async function closeOrchestrationQueue(): Promise<void> {
  if (orchestrationQueue) {
    await orchestrationQueue.close();
    orchestrationQueue = null;
    logger.info('BullMQ Orchestration Queue closed cleanly');
  }
}

export class OrchestrationService {
  /**
   * Triggers a new asynchronous test run, enforcing project authorization,
   * target URL whitelisting, idempotency checks, and enqueuing in BullMQ.
   */
  public static async triggerTestRun(
    organizationId: string,
    userId: string,
    projectId: string,
    input: CreateTestRunSchema
  ): Promise<TestRunDto> {
    if (!Types.ObjectId.isValid(organizationId) || !Types.ObjectId.isValid(projectId) || !Types.ObjectId.isValid(userId)) {
      throw new BadRequestError('Invalid identifier format.');
    }

    const project = await Project.findOne({
      _id: new Types.ObjectId(projectId),
      organizationId: new Types.ObjectId(organizationId),
    });

    if (!project) {
      throw new NotFoundError(`Project '${projectId}' not found in authorized organization.`, 'PROJECT_NOT_FOUND');
    }

    if (project.isArchived) {
      throw new BadRequestError('Cannot trigger test runs on an archived project.', 'PROJECT_ARCHIVED');
    }

    // SSRF Guard: Target URL must strictly match authorized whitelist
    if (!isTargetWhitelisted(input.targetUrl, project.targetWhitelist)) {
      throw new BadRequestError(
        `Target URL '${input.targetUrl}' is not authorized. Must match one of project's whitelisted targets: [${project.targetWhitelist.join(', ')}]`,
        'TARGET_NOT_WHITELISTED'
      );
    }

    // Idempotency verification: Check if identical run requested recently
    const redis = getRedisClient();
    let lockAcquired = false;
    let lockKey = '';

    if (input.idempotencyKey) {
      const recentRun = await TestRun.findOne({
        organizationId: new Types.ObjectId(organizationId),
        projectId: project._id,
        idempotencyKey: input.idempotencyKey,
        createdAt: { $gte: new Date(Date.now() - 60 * 60 * 1000) }, // 1 hour window
      });

      if (recentRun) {
        logger.info(
          { idempotencyKey: input.idempotencyKey, runId: recentRun._id },
          'Returning existing test run due to matching idempotency key'
        );
        return recentRun.toDto();
      }

      // Concurrency protection: Acquire short-lived Redis mutex for this idempotency key
      lockKey = `lock:idempotency:${organizationId}:${projectId}:${input.idempotencyKey}`;
      try {
        const lockRes = await redis.set(lockKey, '1', 'PX', 5000, 'NX');
        if (!lockRes) {
          // Another concurrent request is actively creating this run; poll for its completion
          const pollDeadline = Date.now() + 4000;
          while (Date.now() < pollDeadline) {
            await new Promise((r) => setTimeout(r, 100));
            const existing = await TestRun.findOne({
              organizationId: new Types.ObjectId(organizationId),
              projectId: project._id,
              idempotencyKey: input.idempotencyKey,
            });
            if (existing) {
              logger.info(
                { idempotencyKey: input.idempotencyKey, runId: existing._id },
                'Returning existing test run found after concurrent lock wait'
              );
              return existing.toDto();
            }
          }
        } else {
          lockAcquired = true;
        }
      } catch (redisErr) {
        logger.warn({ redisErr }, 'Redis lock acquisition interrupted; relying on MongoDB unique compound index');
      }
    }

    const targetBranch = input.targetBranch || project.defaultBranch;

    let testRun: ITestRun | null = null;
    try {
      // Re-check after acquiring lock to guarantee uniqueness
      if (input.idempotencyKey) {
        const existing = await TestRun.findOne({
          organizationId: new Types.ObjectId(organizationId),
          projectId: project._id,
          idempotencyKey: input.idempotencyKey,
          createdAt: { $gte: new Date(Date.now() - 60 * 60 * 1000) },
        });
        if (existing) {
          return existing.toDto();
        }
      }

      // Persist new test run in QUEUED state
      testRun = await TestRun.create({
        projectId: project._id,
        organizationId: new Types.ObjectId(organizationId),
        triggeredByUserId: new Types.ObjectId(userId),
        status: TEST_RUN_STATUS.QUEUED,
        jobType: input.jobType,
        targetUrl: input.targetUrl,
        targetBranch,
        targetCommitSha: input.targetCommitSha,
        progress: 0,
        currentStep: 'Enqueued in BullMQ broker',
        attemptCount: 0,
        maxAttempts: 3,
        idempotencyKey: input.idempotencyKey,
        queuedAt: new Date(),
      });

      // Enqueue in BullMQ with deterministic jobId to prevent duplicate queue submissions
      const queue = getOrchestrationQueue();
      const jobId = `run_${testRun._id.toString()}`;

      const payload: OrchestrationJobPayload = {
        contractVersion: WORKER_CONTRACT_VERSION,
        runId: testRun._id.toString(),
        projectId: project._id.toString(),
        organizationId,
        jobType: input.jobType,
        targetUrl: input.targetUrl,
        targetBranch,
        targetCommitSha: input.targetCommitSha,
        enqueuedAt: new Date().toISOString(),
        attemptCount: 1,
      };

      try {
        await queue.add('orchestration-test-job', payload, {
          jobId,
        });
      } catch (enqueueErr) {
        logger.error(
          { runId: testRun._id.toString(), enqueueErr },
          'Failed to enqueue job in task broker; rolling back created test run'
        );
        await TestRun.findByIdAndDelete(testRun._id).catch(() => {});
        throw new Error('Failed to enqueue test run in task broker. Execution rolled back.');
      }

      await AuditLog.create({
        organizationId: new Types.ObjectId(organizationId),
        userId: new Types.ObjectId(userId),
        action: 'RUN_QUEUED',
        entityType: 'TEST_RUN',
        entityId: testRun._id.toString(),
        metadata: {
          projectId: project._id.toString(),
          targetUrl: input.targetUrl,
          jobId,
        },
      });

      logger.info({ runId: testRun._id.toString(), jobId }, 'Test run created and queued successfully');
      return testRun.toDto();
    } catch (createErr: any) {
      if (input.idempotencyKey && (createErr?.code === 11000 || createErr?.name === 'MongoServerError')) {
        logger.info(
          { idempotencyKey: input.idempotencyKey },
          'Concurrent duplicate key detected for idempotency key; returning existing test run'
        );
        const duplicateRun = await TestRun.findOne({
          organizationId: new Types.ObjectId(organizationId),
          projectId: project._id,
          idempotencyKey: input.idempotencyKey,
        });
        if (duplicateRun) {
          return duplicateRun.toDto();
        }
      }
      throw createErr;
    } finally {
      if (lockAcquired && lockKey) {
        await redis.del(lockKey).catch(() => {});
      }
    }
  }

  /**
   * Cooperatively cancels a test run.
   * If still QUEUED, removes from BullMQ and cancels immediately.
   * If RUNNING, sets cancellation flag in Redis so worker halts at next checkpoint.
   */
  public static async cancelTestRun(
    organizationId: string,
    userId: string,
    runId: string,
    reason: string = 'User initiated cancellation'
  ): Promise<TestRunDto> {
    if (!Types.ObjectId.isValid(organizationId) || !Types.ObjectId.isValid(runId) || !Types.ObjectId.isValid(userId)) {
      throw new BadRequestError('Invalid identifier format.');
    }

    const run = await TestRun.findOne({
      _id: new Types.ObjectId(runId),
      organizationId: new Types.ObjectId(organizationId),
    });

    if (!run) {
      throw new NotFoundError(`Test run '${runId}' not found in authorized organization.`, 'RUN_NOT_FOUND');
    }

    if (isTerminalRunStatus(run.status)) {
      throw new BadRequestError(
        `Test run '${runId}' is already in terminal state '${run.status}' and cannot be cancelled.`,
        'RUN_ALREADY_TERMINAL'
      );
    }

    // Set cancellation token in Redis (1 hour expiry)
    const redis = getRedisClient();
    await redis.set(`run_cancel:${runId}`, '1', 'EX', 3600);
    await redis.publish(
      'assurance:run:cancel',
      JSON.stringify({ runId, requestedAt: new Date().toISOString(), reason })
    );

    let updatedRun: ITestRun;

    if (run.status === TEST_RUN_STATUS.QUEUED) {
      // Remove job from BullMQ queue if present
      try {
        const queue = getOrchestrationQueue();
        const job = await queue.getJob(`run_${runId}`);
        if (job) {
          await job.remove();
        }
      } catch (err) {
        logger.warn({ err, runId }, 'Failed to remove job from BullMQ on cancellation');
      }

      // Immediately transition QUEUED run to CANCELLED
      updatedRun = await RunStateService.transition(runId, TEST_RUN_STATUS.CANCELLED, {
        failureReason: reason,
        currentStep: 'Cancelled prior to worker dispatch',
      });
    } else {
      // In RUNNING status, set currentStep to indicate cancellation is requested
      run.currentStep = 'Cancellation requested; halting worker...';
      await run.save();
      updatedRun = run;
    }

    await AuditLog.create({
      organizationId: new Types.ObjectId(organizationId),
      userId: new Types.ObjectId(userId),
      action: 'RUN_CANCELLED',
      entityType: 'TEST_RUN',
      entityId: runId,
      metadata: { reason, previousStatus: run.status },
    });

    return updatedRun.toDto();
  }

  public static async getTestRunById(
    organizationId: string,
    runId: string
  ): Promise<TestRunDto> {
    if (!Types.ObjectId.isValid(organizationId) || !Types.ObjectId.isValid(runId)) {
      throw new BadRequestError('Invalid identifier format.');
    }

    const run = await TestRun.findOne({
      _id: new Types.ObjectId(runId),
      organizationId: new Types.ObjectId(organizationId),
    });

    if (!run) {
      throw new NotFoundError(`Test run '${runId}' not found in authorized organization.`, 'RUN_NOT_FOUND');
    }

    return run.toDto();
  }

  public static async listTestRuns(
    organizationId: string,
    options: { projectId?: string; status?: string; limit?: number; skip?: number } = {}
  ): Promise<TestRunDto[]> {
    if (!Types.ObjectId.isValid(organizationId)) {
      throw new BadRequestError('Invalid organization identifier.');
    }

    const query: Record<string, unknown> = {
      organizationId: new Types.ObjectId(organizationId),
    };

    if (options.projectId) {
      if (!Types.ObjectId.isValid(options.projectId)) {
        throw new BadRequestError('Invalid project identifier filter.');
      }
      query.projectId = new Types.ObjectId(options.projectId);
    }

    if (options.status) {
      query.status = options.status;
    }

    const limit = Math.min(Math.max(1, options.limit || 50), 100);
    const skip = Math.max(0, options.skip || 0);

    const runs = await TestRun.find(query).sort({ createdAt: -1 }).skip(skip).limit(limit);
    return runs.map((r) => r.toDto());
  }

  /**
   * Sweeper check for stale worker jobs. Detects RUNNING runs whose worker
   * failed to emit heartbeats within tolerance (30 seconds).
   */
  public static async checkStaleRuns(staleThresholdMs: number = 30000): Promise<number> {
    const runningRuns = await TestRun.find({ status: TEST_RUN_STATUS.RUNNING });
    const redis = getRedisClient();
    let recoveredCount = 0;

    for (const run of runningRuns) {
      const runId = run._id.toString();
      const heartbeat = await redis.get(`run_heartbeat:${runId}`);

      // If no heartbeat in Redis and the run has been running for longer than staleThresholdMs
      const runningDuration = run.startedAt ? Date.now() - run.startedAt.getTime() : 0;
      if (!heartbeat && runningDuration > staleThresholdMs) {
        logger.warn(
          { runId, runningDuration },
          'Worker heartbeat timeout detected; marking test run as FAILED'
        );

        await RunStateService.transition(runId, TEST_RUN_STATUS.FAILED, {
          failureReason: 'Worker heartbeat timeout: Worker process stopped reporting progress or became unresponsive.',
          currentStep: 'Worker failed heartbeat check (stale run recovery)',
        });

        // Reconcile persisted run state with BullMQ queue: discard and remove stale job
        try {
          const queue = getOrchestrationQueue();
          const job = await queue.getJob(`run_${runId}`);
          if (job) {
            await job.discard();
            await job.remove();
          }
        } catch (jobErr) {
          logger.warn({ runId, error: jobErr }, 'Could not discard/remove BullMQ job for stale run');
        }

        recoveredCount++;
      }
    }

    return recoveredCount;
  }
}
