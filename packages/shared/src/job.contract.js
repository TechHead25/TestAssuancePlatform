/**
 * FROZEN CONTRACT — BullMQ job payload (Shrish -> Alok).
 *
 * The API pushes the minimal message below onto the `test-runs` queue.
 * The worker treats MongoDB as the source of truth and only uses the payload
 * to locate the TestRun document.
 */
import { AdapterType, QUEUE_NAME, Reliability } from './constants.js';

export const JOB_NAME = 'execute-run';
export { QUEUE_NAME };

export const JOB_PAYLOAD_VERSION = 1;

/**
 * @typedef {Object} JobPayload
 * @property {number} version
 * @property {string} runId
 * @property {string} projectId
 * @property {string} targetUrl
 * @property {'PLAYWRIGHT'|'TRIVY'} adapterType
 * @property {Object} config
 * @property {string} enqueuedAt ISO timestamp
 */

/** @returns {JobPayload} */
export function createJobPayload({ runId, projectId, targetUrl, adapterType, config = {} }) {
  const payload = {
    version: JOB_PAYLOAD_VERSION,
    runId: String(runId),
    projectId: String(projectId),
    targetUrl,
    adapterType,
    config: config ?? {},
    enqueuedAt: new Date().toISOString(),
  };
  const { valid, errors } = validateJobPayload(payload);
  if (!valid) throw new Error(`Invalid job payload: ${JSON.stringify(errors)}`);
  return payload;
}

export function validateJobPayload(p = {}) {
  const errors = {};
  if (!p.runId) errors.runId = 'runId is required';
  if (!p.projectId) errors.projectId = 'projectId is required';
  if (typeof p.targetUrl !== 'string' || !/^https?:\/\//i.test(p.targetUrl))
    errors.targetUrl = 'targetUrl must be an http(s) URL';
  if (!Object.values(AdapterType).includes(p.adapterType)) errors.adapterType = 'unknown adapterType';
  if (p.config != null && typeof p.config !== 'object') errors.config = 'config must be an object';
  return { valid: Object.keys(errors).length === 0, errors };
}

/**
 * Deterministic BullMQ job id: one job per (run, attempt). Re-enqueueing the same
 * attempt is a no-op in BullMQ, which gives us producer-side idempotency.
 */
export function jobIdFor(runId, attempt = 1) {
  return `run-${runId}-a${attempt}`;
}

/** Default BullMQ job options — exponential backoff 2s, 4s, 8s. */
export const DEFAULT_JOB_OPTIONS = Object.freeze({
  attempts: Reliability.RETRY_ATTEMPTS,
  backoff: { type: 'exponential', delay: Reliability.RETRY_BACKOFF_BASE_MS },
  removeOnComplete: { count: 1000 },
  removeOnFail: { count: 1000 },
});
