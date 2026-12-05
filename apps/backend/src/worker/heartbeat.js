/**
 * [ALOK] Heartbeat: bumps heartbeatAt every 5s while a job runs. If the fenced write
 * matches nothing, this worker has lost its lease (the sweeper re-assigned the run),
 * so we abort the adapter immediately.
 */
import { Reliability } from '@assurance/shared';
import { heartbeat } from './stateMachine.js';

export function startHeartbeat({ runId, attemptToken, onLeaseLost, intervalMs = Reliability.HEARTBEAT_INTERVAL_MS, log }) {
  let stopped = false;
  const timer = setInterval(async () => {
    if (stopped) return;
    try {
      await heartbeat(runId, attemptToken);
    } catch (err) {
      if (err?.name === 'FencingError') {
        stopped = true;
        clearInterval(timer);
        onLeaseLost?.(err);
      } else {
        log?.warn?.(`Heartbeat write failed: ${err.message}`);
      }
    }
  }, intervalMs);
  timer.unref?.();
  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
