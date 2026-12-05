/**
 * [ALOK] Stale-run sweeper. Every 15s, finds RUNNING runs whose heartbeat is older
 * than 30s (crashed / frozen worker), revokes their attemptToken and re-enqueues
 * them — up to MAX_STALE_ATTEMPTS total attempts, after which they FAIL.
 * Safe to run in every worker replica: revocation is a compare-and-set on the token.
 */
import { Reliability, RunStatus } from '@assurance/shared';
import { TestRun } from '../models/TestRun.model.js';
import { revokeStaleAttempt } from './stateMachine.js';

export async function sweepStaleRuns({
  enqueue,
  staleAfterMs = Reliability.STALE_AFTER_MS,
  maxAttempts = Reliability.MAX_STALE_ATTEMPTS,
  log,
} = {}) {
  const cutoff = new Date(Date.now() - staleAfterMs);
  const stale = await TestRun.find({ status: RunStatus.RUNNING, heartbeatAt: { $lt: cutoff } })
    .select('_id projectId targetUrl adapterType config attemptToken attemptCount workerId')
    .limit(100);

  const result = { requeued: [], failed: [] };
  for (const run of stale) {
    const outcome = await revokeStaleAttempt(run, { maxAttempts });
    if (outcome === 'requeued') {
      result.requeued.push(String(run._id));
      log?.warn?.(`Recovered stale run ${run._id} (attempt ${run.attemptCount}); re-enqueueing`);
      try {
        await enqueue(run, run.attemptCount + 1);
      } catch (err) {
        log?.error?.(`Failed to re-enqueue ${run._id}: ${err.message}`);
      }
    } else if (outcome === 'failed') {
      result.failed.push(String(run._id));
      log?.error?.(`Run ${run._id} exceeded ${maxAttempts} attempts; marked FAILED`);
    }
  }
  return result;
}

export function startStaleSweeper({ enqueue, intervalMs = Reliability.SWEEP_INTERVAL_MS, log, ...opts }) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      await sweepStaleRuns({ enqueue, log, ...opts });
    } catch (err) {
      log?.error?.(`Sweeper error: ${err.message}`);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  return { tick, stop: () => clearInterval(timer) };
}
