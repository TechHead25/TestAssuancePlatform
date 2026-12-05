/**
 * FROZEN CONTRACT — adapter interface & normalized finding (Alok <-> Ayushman).
 *
 * Every adapter is an object/class instance exposing:
 *
 *   type: AdapterType
 *   execute(ctx) => Promise<NormalizedFinding[]>
 *
 * where ctx = {
 *   runId:     string,
 *   targetUrl: string,
 *   config:    Object,              // adapter specific options
 *   signal:    AbortSignal,         // MUST be honoured: stop work & kill child processes on abort
 *   log?:      (level, message) => void,   // optional progress logger provided by the worker
 *   isUrlAllowed?: (url) => Promise<boolean> // optional SSRF guard for redirects/navigation
 * }
 *
 * Adapters throw:
 *   - AdapterError with { transient: true }  for retryable problems (network blips)
 *   - AdapterError with { transient: false } for permanent problems (tool missing, bad config)
 *   - an error with name 'AbortError' when ctx.signal aborts
 */
import { FindingCategory, Severity } from './constants.js';

export const FINDING_FIELDS = Object.freeze([
  'toolName',
  'category',
  'severity',
  'title',
  'evidence',
  'remediation',
]);

const MAX_EVIDENCE = 8_000;

let counter = 0;
function findingId() {
  counter = (counter + 1) % 1_000_000;
  return `f_${Date.now().toString(36)}_${counter.toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

/** Map arbitrary tool severity strings onto the normalized scale. */
export function normalizeSeverity(raw) {
  const s = String(raw ?? '').trim().toUpperCase();
  switch (s) {
    case 'CRITICAL':
    case 'BLOCKER':
      return Severity.CRITICAL;
    case 'HIGH':
    case 'ERROR':
    case 'SEVERE':
      return Severity.HIGH;
    case 'MEDIUM':
    case 'MODERATE':
    case 'WARNING':
    case 'WARN':
      return Severity.MEDIUM;
    case 'LOW':
    case 'MINOR':
      return Severity.LOW;
    case 'INFO':
    case 'INFORMATIONAL':
    case 'NOTE':
    case 'UNKNOWN':
    case 'NEGLIGIBLE':
      return Severity.INFO;
    default:
      return Severity.INFO;
  }
}

function toText(v) {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  try {
    return JSON.stringify(v, null, 2);
  } catch {
    return String(v);
  }
}

/**
 * Build a normalized finding. All adapters MUST create findings through this function.
 * @returns {import('./api.contract.js').NormalizedFinding}
 */
export function createNormalizedFinding({
  toolName,
  category = FindingCategory.FUNCTIONAL,
  severity = Severity.INFO,
  title,
  evidence = '',
  remediation = '',
  ruleId,
  location,
  metadata,
} = {}) {
  if (!toolName) throw new Error('createNormalizedFinding: toolName is required');
  if (!title) throw new Error('createNormalizedFinding: title is required');
  const ev = toText(evidence);
  return {
    id: findingId(),
    toolName: String(toolName),
    category: Object.values(FindingCategory).includes(category) ? category : FindingCategory.FUNCTIONAL,
    severity: Object.values(Severity).includes(severity) ? severity : normalizeSeverity(severity),
    title: String(title).slice(0, 500),
    evidence: ev.length > MAX_EVIDENCE ? `${ev.slice(0, MAX_EVIDENCE)}\n…[truncated]` : ev,
    remediation: toText(remediation),
    ...(ruleId ? { ruleId: String(ruleId) } : {}),
    ...(location ? { location: String(location) } : {}),
    ...(metadata ? { metadata } : {}),
  };
}

export function isNormalizedFinding(f) {
  return (
    f != null &&
    typeof f === 'object' &&
    FINDING_FIELDS.every((k) => typeof f[k] === 'string') &&
    Object.values(Severity).includes(f.severity)
  );
}

/** Error type adapters throw so the worker can decide retry vs fail-fast. */
export class AdapterError extends Error {
  constructor(message, { code = 'ADAPTER_FAILED', transient = false, cause } = {}) {
    super(message, cause ? { cause } : undefined);
    this.name = 'AdapterError';
    this.code = code;
    this.transient = transient;
  }
}

export function isAbortError(err) {
  return err?.name === 'AbortError' || err?.code === 'ABORT_ERR';
}

export function createAbortError(reason = 'Operation aborted') {
  const err = new Error(typeof reason === 'string' ? reason : 'Operation aborted');
  err.name = 'AbortError';
  return err;
}

/** Validates that an object satisfies the adapter interface. */
export function assertAdapter(adapter) {
  if (!adapter || typeof adapter.execute !== 'function' || !adapter.type)
    throw new Error('Adapter must expose { type, execute(ctx) }');
  return adapter;
}
