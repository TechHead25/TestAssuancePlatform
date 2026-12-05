/**
 * [ALOK] Atomic state machine with fencing tokens.
 *
 * Claiming a run generates a fresh UUID `attemptToken` and increments `attemptCount`.
 * EVERY later write (heartbeat, log, progress, final result) filters on
 * { _id: runId, attemptToken } — so a frozen worker that wakes up after the sweeper
 * has re-assigned the run matches zero documents and can never clobber the newer
 * attempt's state.
 */
import { randomUUID } from 'node:crypto';
import { ErrorCode, RunStatus, countBySeverity } from '@assurance/shared';
import { TestRun } from '../models/TestRun.model.js';

export class FencingError extends Error {
  constructor(runId, token, op) {
    super(`Fencing token rejected for run ${runId} (${op}); a newer attempt owns this run`);
    this.name = 'FencingError';
    this.code = ErrorCode.LEASE_LOST;
    this.runId = runId;
    this.token = token;
  }
}

const now = () => new Date();
const MAX_LOGS = 500;

/**
 * Atomically claim a QUEUED run. Returns { run, attemptToken } or null when the run
 * is not claimable (already running elsewhere, cancelled, finished, or deleted).
 */
export async function claimRun(runId, { workerId, maxAttempts = Infinity } = {}) {
  const attemptToken = randomUUID();
  const at = now();
  const run = await TestRun.findOneAndUpdate(
    {
      _id: runId,
      status: RunStatus.QUEUED,
      cancelRequested: { $ne: true },
      attemptCount: { $lt: maxAttempts },
    },
    {
      $set: { status: RunStatus.RUNNING, attemptToken, workerId, heartbeatAt: at, startedAt: at, error: null },
      $inc: { attemptCount: 1 },
      $push: {
        timeline: { status: RunStatus.RUNNING, at, note: `Claimed by ${workerId}` },
        logs: { $each: [{ at, level: 'info', message: `Worker ${workerId} claimed run` }], $slice: -MAX_LOGS },
      },
    },
    { new: true },
  );
  if (!run) return null;
  // Record the attempt number on the timeline entry we just pushed.
  await TestRun.updateOne(
    { _id: runId, attemptToken },
    { $set: { [`timeline.${run.timeline.length - 1}.attempt`]: run.attemptCount } },
  );
  return { run, attemptToken };
}

/** Fenced update: throws FencingError if this attempt no longer owns the run. */
async function fencedUpdate(runId, attemptToken, update, op, extraFilter = {}) {
  const res = await TestRun.updateOne({ _id: runId, attemptToken, ...extraFilter }, update);
  if (res.matchedCount === 0) throw new FencingError(runId, attemptToken, op);
  return res;
}

export function heartbeat(runId, attemptToken) {
  return fencedUpdate(runId, attemptToken, { $set: { heartbeatAt: now() } }, 'heartbeat', {
    status: RunStatus.RUNNING,
  });
}

export function appendLog(runId, attemptToken, level, message) {
  return fencedUpdate(
    runId,
    attemptToken,
    { $push: { logs: { $each: [{ at: now(), level, message: String(message).slice(0, 2000) }], $slice: -MAX_LOGS } } },
    'log',
  );
}

export function completeRun(runId, attemptToken, findings) {
  const at = now();
  return fencedUpdate(
    runId,
    attemptToken,
    {
      $set: {
        status: RunStatus.SUCCEEDED,
        findings,
        severityCounts: countBySeverity(findings),
        finishedAt: at,
        attemptToken: null,
        heartbeatAt: at,
      },
      $push: {
        timeline: { status: RunStatus.SUCCEEDED, at, note: `${findings.length} finding(s)` },
        logs: { $each: [{ at, level: 'info', message: `Completed with ${findings.length} finding(s)` }], $slice: -MAX_LOGS },
      },
    },
    'complete',
    { status: RunStatus.RUNNING },
  );
}

export function failRun(runId, attemptToken, { code = ErrorCode.ADAPTER_FAILED, message }) {
  const at = now();
  return fencedUpdate(
    runId,
    attemptToken,
    {
      $set: { status: RunStatus.FAILED, finishedAt: at, attemptToken: null, error: { code, message } },
      $push: {
        timeline: { status: RunStatus.FAILED, at, note: code },
        logs: { $each: [{ at, level: 'error', message: `${code}: ${message}` }], $slice: -MAX_LOGS },
      },
    },
    'fail',
    { status: RunStatus.RUNNING },
  );
}

export function cancelRun(runId, attemptToken, reason = 'Cancelled by user') {
  const at = now();
  return fencedUpdate(
    runId,
    attemptToken,
    {
      $set: {
        status: RunStatus.CANCELLED,
        finishedAt: at,
        attemptToken: null,
        error: { code: ErrorCode.CANCELLED, message: reason },
      },
      $push: {
        timeline: { status: RunStatus.CANCELLED, at, note: reason },
        logs: { $each: [{ at, level: 'warn', message: reason }], $slice: -MAX_LOGS },
      },
    },
    'cancel',
    { status: RunStatus.RUNNING },
  );
}

/** Transient failure: hand the run back to the queue (RUNNING -> QUEUED). */
export function requeueRun(runId, attemptToken, reason) {
  const at = now();
  return fencedUpdate(
    runId,
    attemptToken,
    {
      $set: { status: RunStatus.QUEUED, attemptToken: null, workerId: null },
      $push: {
        timeline: { status: RunStatus.QUEUED, at, note: `Retry scheduled: ${reason}` },
        logs: { $each: [{ at, level: 'warn', message: `Transient failure, retry scheduled: ${reason}` }], $slice: -MAX_LOGS },
      },
    },
    'requeue',
    { status: RunStatus.RUNNING },
  );
}

/**
 * Used by the sweeper: atomically revoke a stale attempt's token. Filtering on the
 * old token makes concurrent sweepers safe — only one of them wins.
 * @returns {Promise<'requeued'|'failed'|null>}
 */
export async function revokeStaleAttempt(run, { maxAttempts }) {
  const at = now();
  const filter = { _id: run._id, status: RunStatus.RUNNING, attemptToken: run.attemptToken };
  if (run.attemptCount >= maxAttempts) {
    const res = await TestRun.updateOne(filter, {
      $set: {
        status: RunStatus.FAILED,
        attemptToken: null,
        finishedAt: at,
        error: { code: ErrorCode.STALE_MAX_ATTEMPTS, message: `Worker lost ${run.attemptCount} time(s); giving up` },
      },
      $push: {
        timeline: { status: RunStatus.FAILED, at, note: 'Stale: max attempts reached' },
        logs: { at, level: 'error', message: `Heartbeat lost on attempt ${run.attemptCount}; max attempts reached` },
      },
    });
    return res.modifiedCount ? 'failed' : null;
  }
  const res = await TestRun.updateOne(filter, {
    $set: { status: RunStatus.QUEUED, attemptToken: null, workerId: null },
    $push: {
      timeline: { status: RunStatus.QUEUED, at, note: `Recovered stale run (attempt ${run.attemptCount})` },
      logs: { at, level: 'warn', message: `Heartbeat from ${run.workerId ?? 'worker'} lost; token revoked, re-enqueueing` },
    },
  });
  return res.modifiedCount ? 'requeued' : null;
}

/** Mark a queued run as failed without a token (e.g. permanent failure before claim). */
export async function failQueuedRun(runId, { code, message }) {
  const at = now();
  await TestRun.updateOne(
    { _id: runId, status: RunStatus.QUEUED },
    {
      $set: { status: RunStatus.FAILED, finishedAt: at, error: { code, message } },
      $push: { timeline: { status: RunStatus.FAILED, at, note: code }, logs: { at, level: 'error', message } },
    },
  );
}
