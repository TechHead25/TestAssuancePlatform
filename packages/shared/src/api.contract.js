/**
 * FROZEN CONTRACT — REST request/response shapes (Parth <-> Shrish).
 *
 * Every endpoint lives under the `/api` prefix. All responses are JSON.
 * Errors always use the shape: { error: { code, message, details? } }
 */
import { AdapterType, Role, RunStatus, Severity, SEVERITY_ORDER } from './constants.js';

export const API_PREFIX = '/api';

export const Endpoints = Object.freeze({
  register: '/auth/register', // POST  RegisterRequest -> AuthResponse (201)
  login: '/auth/login', // POST  LoginRequest -> AuthResponse
  me: '/auth/me', // GET   -> { user: User }
  projects: '/projects', // GET   -> { projects: Project[] } | POST CreateProjectRequest -> { project } (ADMIN)
  project: (id) => `/projects/${id}`, // GET -> { project } | DELETE (ADMIN) -> 204
  projectTargets: (id) => `/projects/${id}/targets`, // POST AddTargetRequest -> { project } (ADMIN)
  projectTarget: (id, targetId) => `/projects/${id}/targets/${targetId}`, // DELETE (ADMIN) -> { project }
  runs: '/runs', // GET ?projectId&status&limit -> { runs: RunSummary[] } | POST CreateRunRequest -> { run, created }
  run: (id) => `/runs/${id}`, // GET -> { run: RunDetail }
  cancelRun: (id) => `/runs/${id}/cancel`, // POST -> { run: RunDetail }
  // Added (additive): optional AI remediation. aiStatus -> { enabled, model }.
  aiStatus: '/ai/status',
  // POST -> { suggestion: { text, model, createdAt, cached } } (TESTER/ADMIN; 503 when no API key is configured)
  suggestFix: (runId, findingId) => `/runs/${runId}/findings/${encodeURIComponent(findingId)}/suggest-fix`,
  stats: '/stats', // GET -> DashboardStats
  health: '/health', // GET -> { status, mongo, redis }
});

/**
 * @typedef {Object} User
 * @property {string} id
 * @property {string} email
 * @property {string} name
 * @property {'ADMIN'|'TESTER'} role
 */

/**
 * @typedef {Object} Target
 * @property {string} id
 * @property {string} url
 * @property {string} label
 * @property {string} createdAt
 */

/**
 * @typedef {Object} Project
 * @property {string} id
 * @property {string} name
 * @property {string} description
 * @property {Target[]} targets
 * @property {string} createdAt
 */

/**
 * @typedef {Object} NormalizedFinding  (see adapter.contract.js)
 * @property {string} id
 * @property {string} toolName
 * @property {string} category
 * @property {'CRITICAL'|'HIGH'|'MEDIUM'|'LOW'|'INFO'} severity
 * @property {string} title
 * @property {string} evidence
 * @property {string} remediation
 * @property {string} [ruleId]
 * @property {string} [location]
 */

/**
 * @typedef {Object} RunSummary
 * @property {string} id
 * @property {string} projectId
 * @property {string} projectName
 * @property {string} targetUrl
 * @property {'PLAYWRIGHT'|'TRIVY'} adapterType
 * @property {'QUEUED'|'RUNNING'|'SUCCEEDED'|'FAILED'|'CANCELLED'} status
 * @property {number} attemptCount
 * @property {boolean} cancelRequested
 * @property {Object<string, number>} severityCounts  e.g. { CRITICAL: 0, HIGH: 2, ..., total: 5 }
 * @property {string} createdAt
 * @property {string|null} startedAt
 * @property {string|null} finishedAt
 * @property {{code: string, message: string}|null} error
 */

/**
 * @typedef {RunSummary & {
 *   config: Object,
 *   idempotencyKey: string,
 *   heartbeatAt: string|null,
 *   timeline: {status: string, at: string, note?: string}[],
 *   logs: {at: string, level: 'info'|'warn'|'error', message: string}[],
 *   findings: NormalizedFinding[]
 * }} RunDetail
 */

// ---------------------------------------------------------------------------
// Validation helpers (pure functions, usable in browser and Node)
// ---------------------------------------------------------------------------

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function result(errors) {
  return { valid: Object.keys(errors).length === 0, errors };
}

/** Syntactic URL check (scheme + host). Network-level SSRF checks happen server side. */
export function validateTargetUrlSyntax(value) {
  if (typeof value !== 'string' || !value.trim()) return 'URL is required';
  let parsed;
  try {
    parsed = new URL(value.trim());
  } catch {
    return 'URL is not valid';
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) return 'Only http:// and https:// URLs are allowed';
  if (!parsed.hostname) return 'URL must include a hostname';
  if (parsed.username || parsed.password) return 'URLs with embedded credentials are not allowed';
  return null;
}

export function validateRegister(body = {}) {
  const errors = {};
  if (!EMAIL_RE.test(body.email ?? '')) errors.email = 'A valid email is required';
  if (typeof body.password !== 'string' || body.password.length < 8)
    errors.password = 'Password must be at least 8 characters';
  if (typeof body.name !== 'string' || !body.name.trim()) errors.name = 'Name is required';
  return result(errors);
}

export function validateLogin(body = {}) {
  const errors = {};
  if (!EMAIL_RE.test(body.email ?? '')) errors.email = 'A valid email is required';
  if (typeof body.password !== 'string' || !body.password) errors.password = 'Password is required';
  return result(errors);
}

export function validateCreateProject(body = {}) {
  const errors = {};
  if (typeof body.name !== 'string' || body.name.trim().length < 2)
    errors.name = 'Project name must be at least 2 characters';
  if (body.name && body.name.length > 100) errors.name = 'Project name must be at most 100 characters';
  if (body.description != null && typeof body.description !== 'string')
    errors.description = 'Description must be text';
  if (body.targets != null) {
    if (!Array.isArray(body.targets)) errors.targets = 'targets must be an array';
    else {
      body.targets.forEach((t, i) => {
        const err = validateTargetUrlSyntax(typeof t === 'string' ? t : t?.url);
        if (err) errors[`targets.${i}`] = err;
      });
    }
  }
  return result(errors);
}

export function validateAddTarget(body = {}) {
  const errors = {};
  const err = validateTargetUrlSyntax(body.url);
  if (err) errors.url = err;
  if (body.label != null && typeof body.label !== 'string') errors.label = 'Label must be text';
  return result(errors);
}

export function validateCreateRun(body = {}) {
  const errors = {};
  if (!body.projectId) errors.projectId = 'projectId is required';
  if (!body.targetId) errors.targetId = 'targetId is required';
  if (!Object.values(AdapterType).includes(body.adapterType))
    errors.adapterType = `adapterType must be one of ${Object.values(AdapterType).join(', ')}`;
  if (typeof body.idempotencyKey !== 'string' || !UUID_RE.test(body.idempotencyKey))
    errors.idempotencyKey = 'idempotencyKey must be a UUID';
  if (body.config != null && (typeof body.config !== 'object' || Array.isArray(body.config)))
    errors.config = 'config must be an object';
  return result(errors);
}

// ---------------------------------------------------------------------------
// Request payload builders (used by the frontend client)
// ---------------------------------------------------------------------------

export function buildCreateProjectRequest({ name, description = '', targets = [] }) {
  return { name: name?.trim(), description: description?.trim() ?? '', targets };
}

export function buildAddTargetRequest({ url, label = '' }) {
  return { url: url?.trim(), label: label?.trim() ?? '' };
}

/**
 * @param {{projectId: string, targetId: string, adapterType: string, config?: Object, idempotencyKey: string}} p
 */
export function buildCreateRunRequest({ projectId, targetId, adapterType, config = {}, idempotencyKey }) {
  return { projectId, targetId, adapterType, config, idempotencyKey };
}

// ---------------------------------------------------------------------------
// Response helpers
// ---------------------------------------------------------------------------

export function emptySeverityCounts() {
  const counts = { total: 0 };
  for (const s of SEVERITY_ORDER) counts[s] = 0;
  return counts;
}

export function countBySeverity(findings = []) {
  const counts = emptySeverityCounts();
  for (const f of findings) {
    if (counts[f.severity] !== undefined) counts[f.severity] += 1;
    counts.total += 1;
  }
  return counts;
}

export function buildErrorBody(code, message, details) {
  return { error: { code, message, ...(details ? { details } : {}) } };
}

export const VALID_ROLES = Object.values(Role);
export const VALID_STATUSES = Object.values(RunStatus);
export const VALID_SEVERITIES = Object.values(Severity);
