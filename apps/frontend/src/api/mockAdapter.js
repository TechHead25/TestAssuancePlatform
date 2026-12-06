/**
 * [PARTH] Offline mock API matching api.contract.js. Simulates QUEUED → RUNNING →
 * SUCCEEDED transitions over time, idempotency keys, RBAC and SSRF rejections.
 * Data is kept in memory (and mirrored to localStorage when available).
 */
import {
  AdapterType,
  ErrorCode,
  FindingCategory,
  Role,
  RunStatus,
  Severity,
  countBySeverity,
  createNormalizedFinding,
  emptySeverityCounts,
  isTerminalStatus,
  validateAddTarget,
  validateCreateProject,
  validateCreateRun,
  validateLogin,
  validateRegister,
} from '@assurance/shared';

const STORE_KEY = 'assurance.mockdb.v1';
const QUEUE_MS = 2500;
const RUN_MS = 7000;
const delay = (ms = 250) => new Promise((r) => setTimeout(r, ms));
const now = () => new Date().toISOString();
const id = () => Math.random().toString(16).slice(2, 10) + Date.now().toString(16).slice(-8);

class MockError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function seed() {
  const adminId = 'u_admin';
  const projectId = 'p_demo';
  return {
    users: [
      { id: adminId, email: 'admin@assurance.test', name: 'Demo Admin', role: Role.ADMIN, password: 'Admin@12345' },
      { id: 'u_tester', email: 'tester@assurance.test', name: 'Demo Tester', role: Role.TESTER, password: 'Tester@12345' },
    ],
    projects: [
      {
        id: projectId,
        name: 'Demo Website',
        description: 'Sample project (mock mode)',
        createdAt: now(),
        targets: [
          { id: 't_example', url: 'https://example.com/', label: 'example.com', createdAt: now() },
          { id: 't_repo', url: 'https://github.com/OWASP/NodeGoat', label: 'NodeGoat repo', createdAt: now() },
        ],
      },
    ],
    runs: [],
    session: null,
  };
}

let db = load();
function load() {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    /* ignore */
  }
  return seed();
}
function save() {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(db));
  } catch {
    /* ignore */
  }
}

const publicUser = (u) => ({ id: u.id, email: u.email, name: u.name, role: u.role });

function currentUser() {
  const u = db.users.find((x) => x.id === db.session);
  if (!u) throw new MockError(401, ErrorCode.UNAUTHORIZED, 'Authentication required');
  return u;
}
function requireRole(...roles) {
  const u = currentUser();
  if (!roles.includes(u.role)) throw new MockError(403, ErrorCode.FORBIDDEN, `Requires role: ${roles.join(' or ')}`);
  return u;
}
function validate(fn, body) {
  const { valid, errors } = fn(body);
  if (!valid) throw new MockError(400, ErrorCode.VALIDATION_ERROR, 'Request validation failed', errors);
}

/** Mirrors the backend SSRF guard for literal hosts (no DNS in the browser). */
function mockSsrf(url) {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, '');
  const blocked =
    /^(localhost|0\.0\.0\.0)$/i.test(host) ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    host === '::1' ||
    /^f[cd]/i.test(host);
  if (blocked) {
    throw new MockError(400, ErrorCode.SSRF_BLOCKED, `Target resolves to a blocked address (${host}: private/loopback/link-local)`, {
      hostname: host,
    });
  }
}

function fakeFindings(run) {
  const f = (o) => createNormalizedFinding(o);
  if (run.adapterType === AdapterType.TRIVY) {
    return [
      f({ toolName: 'trivy', category: FindingCategory.VULNERABILITY, severity: Severity.CRITICAL, ruleId: 'CVE-2021-44906', title: 'CVE-2021-44906: Prototype pollution in minimist', location: 'package-lock.json → minimist@1.2.5', evidence: 'Package: minimist 1.2.5\nFixed in: 1.2.6', remediation: 'Upgrade minimist from 1.2.5 to 1.2.6 or later.' }),
      f({ toolName: 'trivy', category: FindingCategory.VULNERABILITY, severity: Severity.HIGH, ruleId: 'CVE-2022-24999', title: 'CVE-2022-24999: qs prototype poisoning', location: 'package-lock.json → qs@6.7.0', evidence: 'Package: qs 6.7.0\nFixed in: 6.7.3', remediation: 'Upgrade qs to 6.7.3 or later.' }),
      f({ toolName: 'trivy', category: FindingCategory.MISCONFIGURATION, severity: Severity.HIGH, ruleId: 'AVD-DS-0002', title: "DS002: Image user should not be 'root'", location: 'Dockerfile:1', evidence: 'Specify at least 1 USER command in Dockerfile', remediation: "Add 'USER <non root user name>' to the Dockerfile" }),
      f({ toolName: 'trivy', category: FindingCategory.SECRET, severity: Severity.CRITICAL, ruleId: 'aws-access-key-id', title: 'Exposed secret: AWS Access Key ID', location: 'config/settings.js:12', evidence: 'const key = "AKIA****************"', remediation: 'Rotate the credential and move it to a secret manager.' }),
      f({ toolName: 'trivy', category: FindingCategory.VULNERABILITY, severity: Severity.LOW, ruleId: 'CVE-2023-0001', title: 'CVE-2023-0001: Low-risk ReDoS in debug', location: 'package-lock.json → debug@2.6.8', evidence: 'Package: debug 2.6.8', remediation: 'Upgrade debug to 2.6.9.' }),
    ];
  }
  return [
    f({ toolName: 'playwright', category: FindingCategory.HTTP_ERROR, severity: Severity.MEDIUM, title: 'image returned HTTP 404 Not Found', location: `${run.targetUrl}assets/hero.png`, evidence: `GET ${run.targetUrl}assets/hero.png\n→ 404 Not Found`, remediation: 'Restore the image or fix the reference.' }),
    f({ toolName: 'playwright', category: FindingCategory.JS_ERROR, severity: Severity.HIGH, title: "Uncaught JavaScript error: Cannot read properties of undefined (reading 'cart')", location: run.targetUrl, evidence: "TypeError: Cannot read properties of undefined (reading 'cart')\n    at app.js:120:14", remediation: 'Fix the thrown exception and add error handling.' }),
    f({ toolName: 'playwright', category: FindingCategory.SECURITY_HEADER, severity: Severity.MEDIUM, ruleId: 'header:content-security-policy', title: 'Missing Content-Security-Policy header', location: run.targetUrl, evidence: 'Response headers received:\ncontent-type\ndate\nserver', remediation: "Define a CSP starting with default-src 'self'." }),
    f({ toolName: 'playwright', category: FindingCategory.BROKEN_LINK, severity: Severity.LOW, title: `Broken link: ${run.targetUrl}old-pricing`, location: run.targetUrl, evidence: `${run.targetUrl}old-pricing → HTTP 404`, remediation: 'Update or remove the hyperlink.' }),
    f({ toolName: 'playwright', category: FindingCategory.FUNCTIONAL, severity: Severity.INFO, ruleId: 'summary', title: 'Functional check completed: HTTP 200 in 812 ms', location: run.targetUrl, evidence: 'Title: Example Domain\nLoad time: 812 ms', remediation: 'No action required — informational summary.' }),
  ];
}

/** Advance a run's simulated state based on elapsed time. */
function tick(run) {
  if (isTerminalStatus(run.status)) return run;
  const elapsed = Date.now() - new Date(run.createdAt).getTime();
  if (run.status === RunStatus.QUEUED && elapsed >= QUEUE_MS) {
    run.status = RunStatus.RUNNING;
    run.attemptCount = 1;
    run.startedAt = now();
    run.heartbeatAt = now();
    run.timeline.push({ status: RunStatus.RUNNING, at: now(), note: 'Claimed by mock-worker', attempt: 1 });
    run.logs.push({ at: now(), level: 'info', message: 'Worker mock-worker claimed run' });
    run.logs.push({ at: now(), level: 'info', message: run.adapterType === AdapterType.PLAYWRIGHT ? 'Launching headless Chromium' : 'Running: trivy repo --format json' });
  }
  if (run.status === RunStatus.RUNNING) {
    run.heartbeatAt = now();
    if (elapsed >= QUEUE_MS + RUN_MS) {
      run.findings = fakeFindings(run);
      run.severityCounts = countBySeverity(run.findings);
      run.status = RunStatus.SUCCEEDED;
      run.finishedAt = now();
      run.timeline.push({ status: RunStatus.SUCCEEDED, at: now(), note: `${run.findings.length} finding(s)` });
      run.logs.push({ at: now(), level: 'info', message: `Completed with ${run.findings.length} finding(s)` });
    }
  }
  return run;
}

const summary = (r) => {
  const { findings, logs, timeline, config, idempotencyKey, heartbeatAt, ...rest } = r;
  return rest;
};
const projectName = (pid) => db.projects.find((p) => p.id === pid)?.name ?? 'Deleted project';

export const mockApi = {
  async login(email, password) {
    await delay();
    validate(validateLogin, { email, password });
    const u = db.users.find((x) => x.email === email.toLowerCase() && x.password === password);
    if (!u) throw new MockError(401, ErrorCode.UNAUTHORIZED, 'Invalid email or password');
    db.session = u.id;
    save();
    return { token: `mock.${u.id}`, user: publicUser(u) };
  },
  async register(body) {
    await delay();
    validate(validateRegister, body);
    if (db.users.some((u) => u.email === body.email.toLowerCase())) throw new MockError(409, ErrorCode.CONFLICT, 'An account with this email already exists');
    const u = { id: `u_${id()}`, email: body.email.toLowerCase(), name: body.name, role: Role.TESTER, password: body.password };
    db.users.push(u);
    db.session = u.id;
    save();
    return { token: `mock.${u.id}`, user: publicUser(u) };
  },
  async logout() {
    db.session = null;
    save();
  },
  async me() {
    await delay(50);
    return { user: publicUser(currentUser()) };
  },
  async listProjects() {
    await delay();
    currentUser();
    return { projects: structuredClone(db.projects) };
  },
  async createProject(p) {
    await delay();
    requireRole(Role.ADMIN);
    validate(validateCreateProject, p);
    (p.targets ?? []).forEach((t) => mockSsrf(typeof t === 'string' ? t : t.url));
    const project = {
      id: `p_${id()}`,
      name: p.name.trim(),
      description: p.description ?? '',
      createdAt: now(),
      targets: (p.targets ?? []).map((t) => ({ id: `t_${id()}`, url: typeof t === 'string' ? t : t.url, label: '', createdAt: now() })),
    };
    db.projects.unshift(project);
    save();
    return { project };
  },
  async deleteProject(pid) {
    await delay();
    requireRole(Role.ADMIN);
    db.projects = db.projects.filter((p) => p.id !== pid);
    db.runs = db.runs.filter((r) => r.projectId !== pid);
    save();
    return null;
  },
  async addTarget(pid, t) {
    await delay();
    requireRole(Role.ADMIN);
    validate(validateAddTarget, t);
    mockSsrf(t.url);
    const project = db.projects.find((p) => p.id === pid);
    if (!project) throw new MockError(404, ErrorCode.NOT_FOUND, 'Project not found');
    const url = new URL(t.url).toString();
    if (project.targets.some((x) => x.url === url)) throw new MockError(409, ErrorCode.CONFLICT, 'Target already registered');
    project.targets.push({ id: `t_${id()}`, url, label: t.label ?? '', createdAt: now() });
    save();
    return { project: structuredClone(project) };
  },
  async removeTarget(pid, tid) {
    await delay();
    requireRole(Role.ADMIN);
    const project = db.projects.find((p) => p.id === pid);
    if (!project) throw new MockError(404, ErrorCode.NOT_FOUND, 'Project not found');
    project.targets = project.targets.filter((t) => t.id !== tid);
    save();
    return { project: structuredClone(project) };
  },
  async listRuns({ projectId, status, limit = 50 } = {}) {
    await delay();
    currentUser();
    db.runs.forEach(tick);
    save();
    const runs = db.runs
      .filter((r) => (!projectId || r.projectId === projectId) && (!status || r.status === status))
      .slice(0, Number(limit))
      .map((r) => ({ ...summary(r), projectName: projectName(r.projectId) }));
    return { runs: structuredClone(runs) };
  },
  async createRun(body) {
    await delay();
    const user = requireRole(Role.ADMIN, Role.TESTER);
    validate(validateCreateRun, body);
    const existing = db.runs.find((r) => r.projectId === body.projectId && r.idempotencyKey === body.idempotencyKey);
    if (existing) return { run: structuredClone({ ...tick(existing), projectName: projectName(existing.projectId) }), created: false };
    const project = db.projects.find((p) => p.id === body.projectId);
    if (!project) throw new MockError(404, ErrorCode.NOT_FOUND, 'Project not found');
    const target = project.targets.find((t) => t.id === body.targetId);
    if (!target) throw new MockError(400, ErrorCode.VALIDATION_ERROR, 'Target is not registered for this project');
    const run = {
      id: `r_${id()}`,
      projectId: project.id,
      targetUrl: target.url,
      adapterType: body.adapterType,
      config: body.config ?? {},
      idempotencyKey: body.idempotencyKey,
      status: RunStatus.QUEUED,
      attemptCount: 0,
      cancelRequested: false,
      severityCounts: emptySeverityCounts(),
      createdAt: now(),
      startedAt: null,
      finishedAt: null,
      heartbeatAt: null,
      error: null,
      timeline: [{ status: RunStatus.QUEUED, at: now(), note: 'Run created' }],
      logs: [{ at: now(), level: 'info', message: `Run queued by ${user.email}` }],
      findings: [],
    };
    db.runs.unshift(run);
    save();
    return { run: structuredClone({ ...run, projectName: project.name }), created: true };
  },
  async getRun(rid) {
    await delay(120);
    currentUser();
    const run = db.runs.find((r) => r.id === rid);
    if (!run) throw new MockError(404, ErrorCode.NOT_FOUND, 'Run not found');
    tick(run);
    save();
    return { run: structuredClone({ ...run, projectName: projectName(run.projectId) }) };
  },
  async cancelRun(rid) {
    await delay();
    const user = requireRole(Role.ADMIN, Role.TESTER);
    const run = db.runs.find((r) => r.id === rid);
    if (!run) throw new MockError(404, ErrorCode.NOT_FOUND, 'Run not found');
    tick(run);
    if (isTerminalStatus(run.status)) throw new MockError(409, ErrorCode.INVALID_STATE, `Run is already ${run.status}`);
    run.cancelRequested = true;
    run.status = RunStatus.CANCELLED;
    run.finishedAt = now();
    run.error = { code: ErrorCode.CANCELLED, message: 'Cancelled by user' };
    run.timeline.push({ status: RunStatus.CANCELLED, at: now(), note: `Cancelled by ${user.email}` });
    run.logs.push({ at: now(), level: 'warn', message: `Cancelled by ${user.email}` });
    save();
    return { run: structuredClone({ ...run, projectName: projectName(run.projectId) }) };
  },
  async getStats() {
    await delay();
    currentUser();
    db.runs.forEach(tick);
    const runsByStatus = Object.fromEntries(Object.values(RunStatus).map((s) => [s, 0]));
    db.runs.forEach((r) => (runsByStatus[r.status] += 1));
    const findingsBySeverity = countBySeverity(db.runs.flatMap((r) => r.findings));
    return {
      projects: db.projects.length,
      totalRuns: db.runs.length,
      runsByStatus,
      findingsBySeverity,
      recentRuns: db.runs.slice(0, 10).map((r) => ({ ...summary(r), projectName: projectName(r.projectId) })),
    };
  },
  async health() {
    return { status: 'ok', mongo: 'mock', redis: 'mock' };
  },
  async aiStatus() {
    return { enabled: true, model: 'mock' };
  },
  async suggestFix(rid, findingId) {
    await delay(600);
    requireRole(Role.ADMIN, Role.TESTER);
    const run = db.runs.find((r) => r.id === rid);
    const f = run?.findings.find((x) => x.id === findingId);
    if (!f) throw new MockError(404, ErrorCode.NOT_FOUND, 'Finding not found');
    const text = `## What this means
(Mock AI) ${f.title}

## Risk
Depends on exposure; treat ${f.severity} findings first.

## How to fix
1. ${f.remediation || 'Apply the vendor fix.'}

## How to verify
Re-run the same scan and confirm this finding is gone.`;
    f.aiSuggestion = { text, model: 'mock', createdAt: now() };
    save();
    return { suggestion: { ...f.aiSuggestion, cached: false } };
  },
  /** Test helper */
  __reset() {
    db = seed();
    save();
  },
};
