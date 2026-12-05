/**
 * [ALOK] Cooperative cancellation: polls cancelRequested every 2s and aborts the
 * AbortController handed to the adapter so it can kill browsers / child processes.
 */
import { Reliability } from '@assurance/shared';
import { TestRun } from '../models/TestRun.model.js';

export const AbortReason = Object.freeze({
  CANCELLED: 'CANCELLED',
  TIMEOUT: 'TIMEOUT',
  LEASE_LOST: 'LEASE_LOST',
  SHUTDOWN: 'SHUTDOWN',
});

export function watchCancellation({ runId, controller, intervalMs = Reliability.CANCEL_POLL_INTERVAL_MS, log }) {
  let stopped = false;
  const check = async () => {
    if (stopped || controller.signal.aborted) return;
    try {
      const doc = await TestRun.findById(runId).select('cancelRequested').lean();
      // A deleted run counts as cancelled.
      if (!doc || doc.cancelRequested) {
        stopped = true;
        clearInterval(timer);
        controller.abort(AbortReason.CANCELLED);
      }
    } catch (err) {
      log?.warn?.(`Cancellation poll failed: ${err.message}`);
    }
  };
  const timer = setInterval(check, intervalMs);
  timer.unref?.();
  return {
    check,
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}

/** Abort the controller after `ms` with reason TIMEOUT. */
export function startTimeout(controller, ms) {
  const t = setTimeout(() => controller.abort(AbortReason.TIMEOUT), ms);
  t.unref?.();
  return { stop: () => clearTimeout(t) };
}
