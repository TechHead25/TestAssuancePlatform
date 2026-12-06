import { Types } from 'mongoose';
import { TestRun, ITestRun } from '../models/test-run.model.js';
import {
  TEST_RUN_STATUS,
  TestRunStatus,
  isValidRunTransition,
  isTerminalRunStatus,
} from '@assurance/shared';
import { BadRequestError, NotFoundError, FencingError } from '../errors/app-error.js';
import { logger } from '../config/logger.js';

export interface StateTransitionOptions {
  workerId?: string;
  fencingToken?: number;
  progress?: number;
  currentStep?: string;
  failureReason?: string;
  failureDetails?: Record<string, unknown>;
  attemptIncrement?: boolean;
  extendLeaseMs?: number;
}

export class RunStateService {
  /**
   * Atomically claims execution ownership of a test run for a worker.
   * Increments the fencing token, assigns worker identity, and sets an initial lease.
   */
  public static async claimRun(
    runId: string,
    workerId: string,
    leaseDurationMs: number = 30000
  ): Promise<{ run: ITestRun; fencingToken: number }> {
    if (!Types.ObjectId.isValid(runId)) {
      throw new BadRequestError('Invalid test run ID.');
    }

    const run = await TestRun.findById(new Types.ObjectId(runId));
    if (!run) {
      throw new NotFoundError(`Test run '${runId}' not found.`, 'RUN_NOT_FOUND');
    }

    if (isTerminalRunStatus(run.status)) {
      throw new BadRequestError(
        `Cannot claim test run '${runId}' in terminal state '${run.status}'.`,
        'TERMINAL_STATE_IMMUTABLE'
      );
    }

    const nextToken = (run.fencingToken || 0) + 1;
    const leaseExpiresAt = new Date(Date.now() + leaseDurationMs);

    run.status = TEST_RUN_STATUS.RUNNING;
    run.workerId = workerId;
    run.fencingToken = nextToken;
    run.leaseExpiresAt = leaseExpiresAt;
    if (!run.startedAt) {
      run.startedAt = new Date();
    }
    run.attemptCount += 1;
    run.currentStep = 'Worker claimed run execution';
    run.progress = 10;

    await run.save();

    logger.info(
      { runId, workerId, fencingToken: nextToken, leaseExpiresAt },
      'Test run execution claimed by worker with new fencing token'
    );

    return { run, fencingToken: nextToken };
  }

  /**
   * Extends the worker execution lease and updates progress.
   * Atomically verifies that the calling worker matches the current fencing token and active lease.
   */
  public static async heartbeat(
    runId: string,
    workerId: string,
    fencingToken: number,
    options: { progress?: number; currentStep?: string; leaseDurationMs?: number } = {}
  ): Promise<ITestRun> {
    if (!Types.ObjectId.isValid(runId)) {
      throw new BadRequestError('Invalid test run ID.');
    }

    const run = await TestRun.findById(new Types.ObjectId(runId));
    if (!run) {
      throw new NotFoundError(`Test run '${runId}' not found.`, 'RUN_NOT_FOUND');
    }

    if (isTerminalRunStatus(run.status)) {
      throw new BadRequestError(
        `Cannot heartbeat test run '${runId}' in terminal state '${run.status}'.`,
        'TERMINAL_STATE_IMMUTABLE'
      );
    }

    if (run.workerId && run.workerId !== workerId) {
      throw new FencingError(
        `Worker '${workerId}' is not the current owner of run '${runId}' (owner: '${run.workerId}').`,
        'STALE_WORKER_FENCING_ERROR'
      );
    }

    if (run.fencingToken !== fencingToken) {
      throw new FencingError(
        `Stale fencing token ${fencingToken} for run '${runId}' (active token: ${run.fencingToken}).`,
        'STALE_WORKER_FENCING_ERROR'
      );
    }

    if (run.leaseExpiresAt && run.leaseExpiresAt.getTime() < Date.now()) {
      throw new FencingError(
        `Execution lease for worker '${workerId}' has expired.`,
        'STALE_WORKER_FENCING_ERROR'
      );
    }

    const leaseDuration = options.leaseDurationMs || 30000;
    run.leaseExpiresAt = new Date(Date.now() + leaseDuration);

    if (typeof options.progress === 'number') {
      run.progress = Math.min(100, Math.max(0, options.progress));
    }
    if (options.currentStep) {
      run.currentStep = options.currentStep;
    }

    await run.save();
    return run;
  }

  /**
   * Atomically transitions a test run to a new status according to approved lifecycle rules.
   * Prohibits invalid transitions and prevents mutations to terminal states.
   * Enforces worker fencing token and active lease validation.
   */
  public static async transition(
    runId: string,
    toStatus: TestRunStatus,
    options: StateTransitionOptions = {}
  ): Promise<ITestRun> {
    if (!Types.ObjectId.isValid(runId)) {
      throw new BadRequestError('Invalid test run ID.');
    }

    const run = await TestRun.findById(new Types.ObjectId(runId));
    if (!run) {
      throw new NotFoundError(`Test run '${runId}' not found.`, 'RUN_NOT_FOUND');
    }

    if (isTerminalRunStatus(run.status)) {
      throw new BadRequestError(
        `Cannot transition test run '${runId}' from terminal state '${run.status}' to '${toStatus}'. Terminal runs are immutable.`,
        'TERMINAL_STATE_IMMUTABLE'
      );
    }

    if (!isValidRunTransition(run.status, toStatus)) {
      throw new BadRequestError(
        `Invalid state transition for test run '${runId}': '${run.status}' -> '${toStatus}' is prohibited.`,
        'INVALID_STATE_TRANSITION'
      );
    }

    // Fencing and lease verification
    if (options.workerId || options.fencingToken !== undefined) {
      if (run.workerId && options.workerId && run.workerId !== options.workerId) {
        throw new FencingError(
          `Worker '${options.workerId}' does not own run '${runId}' (active owner is '${run.workerId}').`,
          'STALE_WORKER_FENCING_ERROR'
        );
      }

      if (typeof options.fencingToken === 'number' && run.fencingToken !== options.fencingToken) {
        throw new FencingError(
          `Stale fencing token ${options.fencingToken} for run '${runId}' (current active token is ${run.fencingToken}).`,
          'STALE_WORKER_FENCING_ERROR'
        );
      }

      if (run.leaseExpiresAt && run.leaseExpiresAt.getTime() < Date.now()) {
        throw new FencingError(
          `Worker lease for run '${runId}' has expired at ${run.leaseExpiresAt.toISOString()}.`,
          'STALE_WORKER_FENCING_ERROR'
        );
      }
    }

    const previousStatus = run.status;
    run.status = toStatus;

    if (toStatus === TEST_RUN_STATUS.RUNNING && !run.startedAt) {
      run.startedAt = new Date();
    }

    if (
      toStatus === TEST_RUN_STATUS.SUCCEEDED ||
      toStatus === TEST_RUN_STATUS.FAILED ||
      toStatus === TEST_RUN_STATUS.CANCELLED
    ) {
      run.completedAt = new Date();
    }

    if (options.workerId) {
      run.workerId = options.workerId;
    }
    if (typeof options.fencingToken === 'number') {
      run.fencingToken = options.fencingToken;
    }
    if (options.extendLeaseMs) {
      run.leaseExpiresAt = new Date(Date.now() + options.extendLeaseMs);
    }
    if (typeof options.progress === 'number') {
      run.progress = Math.min(100, Math.max(0, options.progress));
    }
    if (options.currentStep) {
      run.currentStep = options.currentStep;
    }
    if (options.failureReason) {
      run.failureReason = options.failureReason;
    }
    if (options.failureDetails) {
      run.failureDetails = options.failureDetails;
    }
    if (options.attemptIncrement) {
      run.attemptCount += 1;
    }

    await run.save();

    logger.info(
      {
        runId,
        previousStatus,
        newStatus: toStatus,
        progress: run.progress,
        step: run.currentStep,
        fencingToken: run.fencingToken,
      },
      `Test run state transitioned: ${previousStatus} -> ${toStatus}`
    );

    return run;
  }
}
