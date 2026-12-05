/**
 * [ALOK] BullMQ job processor.
 *
 *   claim (fenced) -> heartbeat + cancel watcher + timeout -> SSRF re-check
 *   -> adapter.execute({ signal }) -> fenced completion
 *
 * Error policy:
 *   transient (network blips, AdapterError{transient:true}) -> run back to QUEUED and
 *     rethrow so BullMQ retries with exponential backoff 2s, 4s, 8s
 *   permanent (bad config, tool missing, SSRF)               -> FAILED immediately
 *   cancelled / timeout                                       -> CANCELLED / FAILED
 *   fencing token rejected                                    -> drop silently (newer attempt owns run)
 */
import os from 'node:os';
import { Queue, UnrecoverableError } from 'bullmq';
import {
  DEFAULT_JOB_OPTIONS,
  ErrorCode,
  JOB_NAME,
  QUEUE_NAME,
  RunStatus,
  createJobPayload,
  isAbortError,
  isNormalizedFinding,
  jobIdFor,
} from '@assurance/shared';
import { TestRun } from '../models/TestRun.model.js';
import { AbortReason, startTimeout, watchCancellation } from './cancellation.js';
import { startHeartbeat } from './heartbeat.js';
import { appendLog, cancelRun, claimRun, completeRun, failRun, requeueRun } from './stateMachine.js';

const TRANSIENT_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'EAI_AGAIN',
  'EPIPE',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'ESOCKETTIMEDOUT',
  ErrorCode.TRANSIENT_ERROR,
]);

export function isTransientError(err) {
  if (!err) return false;
  if (typeof err.transient === 'boolean') return err.transient;
  if (TRANSIENT_CODES.has(err.code)) return true;
  if (err.cause && TRANSIENT_CODES.has(err.cause.code)) return true;
  return /net::ERR_(CONNECTION|TIMED_OUT|NETWORK|INTERNET_DISCONNECTED|NAME_NOT_RESOLVED)/.test(err.message ?? '');
}

export const defaultWorkerId = () => `${os.hostname()}:${process.pid}`;

/** Producer used by the worker to re-enqueue recovered runs. */
export function createRequeuer(connection, queueName = QUEUE_NAME) {
  const queue = new Queue(queueName, { connection });
  return {
    queue,
    async enqueue(run, attempt) {
      const payload = createJobPayload({
        runId: run._id,
        projectId: run.projectId,
        targetUrl: run.targetUrl,
        adapterType: run.adapterType,
        config: run.config,
      });
      return queue.add(JOB_NAME, payload, { ...DEFAULT_JOB_OPTIONS, jobId: jobIdFor(payload.runId, attempt) });
    },
    close: () => queue.close(),
  };
}

/** Race a promise against an AbortSignal so a misbehaving adapter can't hang the worker. */
function raceAbort(promise, signal) {
  if (signal.aborted) return Promise.reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(Object.assign(new Error(`Aborted: ${signal.reason}`), { name: 'AbortError' }));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener('abort', onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener('abort', onAbort);
        reject(e);
      },
    );
  });
}

/**
 * @param {Object} deps
 * @param {(type: string) => {execute: Function}} deps.getAdapter
 * @param {(url: string) => Promise<void>} [deps.guardUrl]       throws if URL is unsafe (execution-time SSRF)
 * @param {(url: string) => Promise<boolean>} [deps.isUrlAllowed] non-throwing guard handed to adapters
 * @param {string} [deps.workerId]
 * @param {number} [deps.jobTimeoutMs]
 * @param {Object} [deps.intervals] override heartbeat / cancel poll intervals (tests)
 * @param {Set<AbortController>} [deps.active] tracks in-flight controllers for graceful shutdown
 */
export function createProcessor({
  getAdapter,
  guardUrl = async () => {},
  isUrlAllowed,
  workerId = defaultWorkerId(),
  jobTimeoutMs = 5 * 60_000,
  intervals = {},
  active = new Set(),
  logger,
}) {
  return async function processJob(job) {
    const { runId } = job.data;
    const claim = await claimRun(runId, { workerId });
    if (!claim) {
      const doc = await TestRun.findById(runId).select('status').lean();
      const reason = doc ? `run is ${doc.status}` : 'run deleted';
      logger?.info?.(`Skipping job ${job.id}: ${reason}`);
      return { skipped: true, reason };
    }

    const { run, attemptToken } = claim;
    const controller = new AbortController();
    active.add(controller);
    const runLog = (level, message) => appendLog(runId, attemptToken, level, message).catch(() => {});

    const hb = startHeartbeat({
      runId,
      attemptToken,
      intervalMs: intervals.heartbeatMs,
      onLeaseLost: () => controller.abort(AbortReason.LEASE_LOST),
      log: logger,
    });
    const cancelWatch = watchCancellation({ runId, controller, intervalMs: intervals.cancelPollMs, log: logger });
    const timeout = startTimeout(controller, run.config?.timeoutMs ?? jobTimeoutMs);
    const cleanup = () => {
      hb.stop();
      cancelWatch.stop();
      timeout.stop();
      active.delete(controller);
    };

    try {
      await runLog('info', `Attempt ${run.attemptCount} started (${run.adapterType} → ${run.targetUrl})`);

      // Execution-time SSRF re-check (DNS may have been rebound since authorization).
      try {
        await guardUrl(run.targetUrl);
      } catch (err) {
        await failRun(runId, attemptToken, { code: err.code ?? ErrorCode.SSRF_BLOCKED, message: err.message });
        return { status: RunStatus.FAILED, code: err.code };
      }

      let adapter;
      try {
        adapter = getAdapter(run.adapterType);
      } catch (err) {
        await failRun(runId, attemptToken, { code: ErrorCode.ADAPTER_NOT_FOUND, message: err.message });
        return { status: RunStatus.FAILED, code: ErrorCode.ADAPTER_NOT_FOUND };
      }

      const raw = await raceAbort(
        Promise.resolve().then(() =>
          adapter.execute({
            runId: String(runId),
            targetUrl: run.targetUrl,
            config: run.config ?? {},
            signal: controller.signal,
            log: runLog,
            isUrlAllowed,
          }),
        ),
        controller.signal,
      );

      const findings = (Array.isArray(raw) ? raw : []).filter(isNormalizedFinding);
      if (Array.isArray(raw) && findings.length !== raw.length) {
        await runLog('warn', `Dropped ${raw.length - findings.length} finding(s) not matching the contract`);
      }
      await completeRun(runId, attemptToken, findings);
      return { status: RunStatus.SUCCEEDED, findings: findings.length };
    } catch (err) {
      return await handleFailure(err);
    } finally {
      cleanup();
    }

    async function handleFailure(err) {
      if (err?.name === 'FencingError') {
        logger?.warn?.(`Run ${runId}: ${err.message}`);
        return { fenced: true };
      }
      try {
        const reason = controller.signal.aborted ? controller.signal.reason : null;
        if (reason === AbortReason.LEASE_LOST) {
          logger?.warn?.(`Run ${runId}: lease lost, abandoning attempt`);
          return { fenced: true };
        }
        if (reason === AbortReason.CANCELLED) {
          await cancelRun(runId, attemptToken, 'Cancelled by user during execution');
          return { status: RunStatus.CANCELLED };
        }
        if (reason === AbortReason.TIMEOUT) {
          await failRun(runId, attemptToken, { code: ErrorCode.TIMEOUT, message: 'Adapter exceeded the job timeout' });
          return { status: RunStatus.FAILED, code: ErrorCode.TIMEOUT };
        }
        const shuttingDown = reason === AbortReason.SHUTDOWN;
        if (shuttingDown || (!isAbortError(err) && isTransientError(err))) {
          const maxAttempts = job.opts?.attempts ?? 1;
          const isLastAttempt = (job.attemptsMade ?? 0) + 1 >= maxAttempts;
          if (isLastAttempt && !shuttingDown) {
            await failRun(runId, attemptToken, {
              code: ErrorCode.RETRIES_EXHAUSTED,
              message: `Gave up after ${maxAttempts} attempt(s): ${err.message}`,
            });
            return { status: RunStatus.FAILED, code: ErrorCode.RETRIES_EXHAUSTED };
          }
          await requeueRun(runId, attemptToken, shuttingDown ? 'worker shutting down' : err.message);
          throw Object.assign(new Error(`Transient failure: ${err.message}`), { transient: true });
        }
        await failRun(runId, attemptToken, {
          code: err?.code && typeof err.code === 'string' ? err.code : ErrorCode.ADAPTER_FAILED,
          message: err?.message ?? 'Unknown adapter error',
        });
        return { status: RunStatus.FAILED, code: err?.code };
      } catch (inner) {
        if (inner?.transient) throw inner; // let BullMQ schedule the retry
        if (inner?.name === 'FencingError') return { fenced: true };
        throw new UnrecoverableError(inner.message);
      }
    }
  };
}
