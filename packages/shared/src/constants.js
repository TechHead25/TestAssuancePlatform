/**
 * FROZEN CONTRACT — constants shared by every workstream.
 * Do not change values without agreement from all four members.
 */

/** Lifecycle states of a TestRun. */
export const RunStatus = Object.freeze({
  QUEUED: 'QUEUED',
  RUNNING: 'RUNNING',
  SUCCEEDED: 'SUCCEEDED',
  FAILED: 'FAILED',
  CANCELLED: 'CANCELLED',
});

/** States from which a run can never move again. */
export const TERMINAL_STATUSES = Object.freeze([
  RunStatus.SUCCEEDED,
  RunStatus.FAILED,
  RunStatus.CANCELLED,
]);

/** States in which the UI should keep polling. */
export const ACTIVE_STATUSES = Object.freeze([RunStatus.QUEUED, RunStatus.RUNNING]);

/** Allowed state transitions (the state machine both API and worker obey). */
export const RUN_TRANSITIONS = Object.freeze({
  [RunStatus.QUEUED]: Object.freeze([RunStatus.RUNNING, RunStatus.CANCELLED, RunStatus.FAILED]),
  // RUNNING -> QUEUED happens on transient retry or stale-run recovery.
  [RunStatus.RUNNING]: Object.freeze([
    RunStatus.SUCCEEDED,
    RunStatus.FAILED,
    RunStatus.CANCELLED,
    RunStatus.QUEUED,
  ]),
  [RunStatus.SUCCEEDED]: Object.freeze([]),
  [RunStatus.FAILED]: Object.freeze([]),
  [RunStatus.CANCELLED]: Object.freeze([]),
});

export function isTerminalStatus(status) {
  return TERMINAL_STATUSES.includes(status);
}

export function canTransition(from, to) {
  return Boolean(RUN_TRANSITIONS[from]?.includes(to));
}

/** Supported testing engines. */
export const AdapterType = Object.freeze({
  PLAYWRIGHT: 'PLAYWRIGHT',
  TRIVY: 'TRIVY',
  // Added (additive): OWASP ZAP web vulnerability scanning and Grafana k6 load testing.
  ZAP: 'ZAP',
  K6: 'K6',
});

export const ADAPTER_LABELS = Object.freeze({
  [AdapterType.PLAYWRIGHT]: 'Playwright browser check (+ axe accessibility, cookies, TLS)',
  [AdapterType.TRIVY]: 'Code & dependency scan (Trivy / Semgrep / Gitleaks)',
  [AdapterType.ZAP]: 'OWASP ZAP web vulnerability scan (DAST)',
  [AdapterType.K6]: 'k6 load & performance test',
});

/** Normalized severity levels, most severe first. */
export const Severity = Object.freeze({
  CRITICAL: 'CRITICAL',
  HIGH: 'HIGH',
  MEDIUM: 'MEDIUM',
  LOW: 'LOW',
  INFO: 'INFO',
});

export const SEVERITY_ORDER = Object.freeze([
  Severity.CRITICAL,
  Severity.HIGH,
  Severity.MEDIUM,
  Severity.LOW,
  Severity.INFO,
]);

/** Finding categories produced by adapters. */
export const FindingCategory = Object.freeze({
  FUNCTIONAL: 'FUNCTIONAL',
  HTTP_ERROR: 'HTTP_ERROR',
  JS_ERROR: 'JS_ERROR',
  CONSOLE_ERROR: 'CONSOLE_ERROR',
  BROKEN_LINK: 'BROKEN_LINK',
  SECURITY_HEADER: 'SECURITY_HEADER',
  VULNERABILITY: 'VULNERABILITY',
  MISCONFIGURATION: 'MISCONFIGURATION',
  SECRET: 'SECRET',
  CODE_ISSUE: 'CODE_ISSUE',
  // Added (additive, backwards compatible): axe-core WCAG checks and TLS certificate/protocol checks.
  ACCESSIBILITY: 'ACCESSIBILITY',
  TLS: 'TLS',
  WEB_VULNERABILITY: 'WEB_VULNERABILITY',
  PERFORMANCE: 'PERFORMANCE',
});

/** User roles for RBAC. */
export const Role = Object.freeze({
  ADMIN: 'ADMIN',
  TESTER: 'TESTER',
});

/** Machine-readable error codes returned by the API and recorded on runs. */
export const ErrorCode = Object.freeze({
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHORIZED: 'UNAUTHORIZED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  SSRF_BLOCKED: 'SSRF_BLOCKED',
  INVALID_URL: 'INVALID_URL',
  DNS_RESOLUTION_FAILED: 'DNS_RESOLUTION_FAILED',
  INVALID_STATE: 'INVALID_STATE',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
  // Worker / adapter errors
  ADAPTER_NOT_FOUND: 'ADAPTER_NOT_FOUND',
  ADAPTER_FAILED: 'ADAPTER_FAILED',
  TOOL_NOT_INSTALLED: 'TOOL_NOT_INSTALLED',
  TRANSIENT_ERROR: 'TRANSIENT_ERROR',
  TIMEOUT: 'TIMEOUT',
  CANCELLED: 'CANCELLED',
  LEASE_LOST: 'LEASE_LOST',
  STALE_MAX_ATTEMPTS: 'STALE_MAX_ATTEMPTS',
  RETRIES_EXHAUSTED: 'RETRIES_EXHAUSTED',
});

/** Reliability tuning shared by worker, API and UI. */
export const Reliability = Object.freeze({
  HEARTBEAT_INTERVAL_MS: 5_000,
  SWEEP_INTERVAL_MS: 15_000,
  STALE_AFTER_MS: 30_000,
  MAX_STALE_ATTEMPTS: 3,
  CANCEL_POLL_INTERVAL_MS: 2_000,
  RETRY_BACKOFF_BASE_MS: 2_000, // exponential: 2s, 4s, 8s
  RETRY_ATTEMPTS: 4, // 1 initial try + 3 retries
  UI_POLL_INTERVAL_MS: 2_000,
});

export const QUEUE_NAME = 'test-runs';
