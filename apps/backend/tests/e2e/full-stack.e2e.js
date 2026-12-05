/**
 * Full-stack end-to-end suite. Runs against a LIVE deployment
 * (UI → API → Redis/BullMQ → worker → Playwright/Trivy → MongoDB → UI).
 *
 *   docker compose --env-file .env.docker up -d --build
 *   docker compose exec backend-api node src/config/seed.js
 *   npm run test:e2e
 *
 * Env:
 *   E2E_API     default http://localhost:4000/api
 *   E2E_WEB     default http://localhost:8081
 *   E2E_TRIVY   set to 0 to skip the (slow, first run downloads the vuln DB) Trivy scan
 *   E2E_DOCKER  set to 0 to skip the worker-crash test (needs the docker CLI)
 *   E2E_COMPOSE_ARGS  extra args for `docker compose`, default "--env-file .env.docker"
 */
import { execSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium } from 'playwright';
import { ErrorCode, RunStatus, isTerminalStatus } from '@assurance/shared';

const API = process.env.E2E_API ?? 'http://localhost:4000/api';
const WEB = process.env.E2E_WEB ?? 'http://localhost:8081';
const RUN_TRIVY = process.env.E2E_TRIVY !== '0';
const RUN_DOCKER = process.env.E2E_DOCKER !== '0';
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');
const COMPOSE = `docker compose ${process.env.E2E_COMPOSE_ARGS ?? '--env-file .env.docker'}`;

const ADMIN = { email: 'admin@assurance.test', password: 'Admin@12345' };
const TESTER = { email: 'tester@assurance.test', password: 'Tester@12345' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(method, p, { token, body } = {}) {
  const res = await fetch(`${API}${p}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  return { status: res.status, data };
}

async function login(creds) {
  const { status, data } = await call('POST', '/auth/login', { body: creds });
  if (status !== 200) throw new Error(`Login failed for ${creds.email} (${status}) — did you run the seed?`);
  return data.token;
}

async function waitFor(token, runId, predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  let run;
  while (Date.now() < deadline) {
    run = (await call('GET', `/runs/${runId}`, { token })).data.run;
    if (predicate(run)) return run;
    await sleep(1000);
  }
  throw new Error(`Timed out waiting for ${label}; last status ${run?.status}, logs:\n${run?.logs?.map((l) => l.message).join('\n')}`);
}
const terminal = (r) => isTerminalStatus(r.status);

let adminToken;
let testerToken;
let project;
const targetId = (url) => project.targets.find((t) => t.url === url).id;
const EXAMPLE = 'https://example.com/';
const SLOW = 'https://en.wikipedia.org/wiki/Main_Page';
const REPO = 'https://github.com/OWASP/NodeGoat';

async function startRun(token, url, adapterType, config = {}, idempotencyKey = crypto.randomUUID()) {
  const res = await call('POST', '/runs', {
    token,
    body: { projectId: project.id, targetId: targetId(url), adapterType, config, idempotencyKey },
  });
  expect([200, 201]).toContain(res.status);
  return res;
}

beforeAll(async () => {
  const health = await call('GET', '/health');
  expect(health.data, 'API health').toMatchObject({ status: 'ok', mongo: 'connected', redis: 'connected' });
  adminToken = await login(ADMIN);
  testerToken = await login(TESTER);
  const res = await call('POST', '/projects', {
    token: adminToken,
    body: { name: `E2E ${new Date().toISOString()}`, description: 'Created by full-stack.e2e.js', targets: [EXAMPLE, SLOW, REPO] },
  });
  expect(res.status).toBe(201);
  project = res.data.project;
});

afterAll(async () => {
  if (project) await call('DELETE', `/projects/${project.id}`, { token: adminToken });
});

describe('security controls on the live API', () => {
  it('blocks SSRF targets with 400 (real DNS)', async () => {
    for (const url of ['http://127.0.0.1', 'http://169.254.169.254/latest/meta-data/', 'http://localhost:4000', 'http://10.0.0.1']) {
      const res = await call('POST', `/projects/${project.id}/targets`, { token: adminToken, body: { url } });
      expect(res.status, url).toBe(400);
      expect(res.data.error.code).toBe(ErrorCode.SSRF_BLOCKED);
    }
  });

  it('enforces RBAC: tester cannot manage projects', async () => {
    const res = await call('POST', '/projects', { token: testerToken, body: { name: 'nope' } });
    expect(res.status).toBe(403);
  });
});

describe('Playwright functional run through the real queue + worker', () => {
  let runId;

  it('is idempotent: replaying the same key returns the same run', async () => {
    const key = crypto.randomUUID();
    const [a, b] = await Promise.all([
      startRun(testerToken, EXAMPLE, 'PLAYWRIGHT', { maxLinks: 5 }, key),
      startRun(testerToken, EXAMPLE, 'PLAYWRIGHT', { maxLinks: 5 }, key),
    ]);
    expect(a.data.run.id).toBe(b.data.run.id);
    expect([a.status, b.status].sort()).toEqual([200, 201]);
    runId = a.data.run.id;
  });

  it('goes QUEUED → RUNNING → SUCCEEDED with normalized findings', async () => {
    const run = await waitFor(testerToken, runId, terminal, 120_000, 'playwright run');
    expect(run.status, run.error?.message).toBe(RunStatus.SUCCEEDED);
    expect(run.attemptCount).toBe(1);
    expect(run.timeline.map((t) => t.status)).toEqual([RunStatus.QUEUED, RunStatus.RUNNING, RunStatus.SUCCEEDED]);
    expect(run.findings.length).toBeGreaterThan(0);
    expect(run.findings.some((f) => f.ruleId === 'summary')).toBe(true);
    expect(run.findings.some((f) => f.category === 'SECURITY_HEADER')).toBe(true); // example.com lacks CSP
    expect(run.severityCounts.total).toBe(run.findings.length);
  });
});

describe('mid-run cancellation', () => {
  it('cancels a RUNNING run cooperatively', async () => {
    const { data } = await startRun(testerToken, SLOW, 'PLAYWRIGHT', { waitUntil: 'networkidle', maxLinks: 200 });
    const id = data.run.id;
    await waitFor(testerToken, id, (r) => r.status === RunStatus.RUNNING || terminal(r), 60_000, 'run to start');
    const cancel = await call('POST', `/runs/${id}/cancel`, { token: testerToken });
    expect(cancel.status).toBe(200);
    const run = await waitFor(testerToken, id, terminal, 30_000, 'cancellation');
    expect(run.status).toBe(RunStatus.CANCELLED);
  });

  it('cancels a QUEUED run immediately', async () => {
    // Fill both worker slots first so the next run stays queued.
    const blockers = await Promise.all([1, 2].map(() => startRun(testerToken, SLOW, 'PLAYWRIGHT', { waitUntil: 'networkidle', maxLinks: 200 })));
    const { data } = await startRun(testerToken, EXAMPLE, 'PLAYWRIGHT');
    const res = await call('POST', `/runs/${data.run.id}/cancel`, { token: testerToken });
    expect([RunStatus.CANCELLED, RunStatus.RUNNING]).toContain(res.data.run.status);
    const run = await waitFor(testerToken, data.run.id, terminal, 30_000, 'queued cancel');
    expect(run.status).toBe(RunStatus.CANCELLED);
    await Promise.all(blockers.map((b) => call('POST', `/runs/${b.data.run.id}/cancel`, { token: testerToken })));
  });
});

describe.skipIf(!RUN_DOCKER)('worker crash recovery (kills the worker container)', () => {
  it('recovers a run whose worker died mid-execution', async () => {
    const { data } = await startRun(testerToken, SLOW, 'PLAYWRIGHT', { waitUntil: 'networkidle', maxLinks: 60 });
    const id = data.run.id;
    await waitFor(testerToken, id, (r) => r.status === RunStatus.RUNNING, 60_000, 'run to start');
    execSync(`${COMPOSE} kill worker`, { cwd: REPO_ROOT, stdio: 'ignore' });
    await sleep(3000);
    execSync(`${COMPOSE} start worker`, { cwd: REPO_ROOT, stdio: 'ignore' });
    // Heartbeat goes stale after 30s → sweeper revokes the token and re-enqueues attempt 2.
    const run = await waitFor(testerToken, id, terminal, 240_000, 'recovery');
    expect(run.status, run.error?.message).toBe(RunStatus.SUCCEEDED);
    expect(run.attemptCount).toBeGreaterThanOrEqual(2);
    expect(run.timeline.some((t) => /stale/i.test(t.note ?? ''))).toBe(true);
  });
});

describe.skipIf(!RUN_TRIVY)('Trivy security scan (real CLI)', () => {
  it('scans a vulnerable repository and normalizes CVEs', async () => {
    const { data } = await startRun(testerToken, REPO, 'TRIVY', { scanType: 'repo', severities: ['CRITICAL', 'HIGH'] });
    const run = await waitFor(testerToken, data.run.id, terminal, 600_000, 'trivy scan');
    expect(run.status, run.error?.message).toBe(RunStatus.SUCCEEDED);
    expect(run.findings.length).toBeGreaterThan(0);
    expect(run.findings.every((f) => f.toolName === 'trivy')).toBe(true);
    expect(run.findings.some((f) => /^CVE-|^GHSA-/.test(f.ruleId ?? ''))).toBe(true);
    expect(run.findings.every((f) => ['CRITICAL', 'HIGH'].includes(f.severity))).toBe(true);
  });
});

describe('dashboard UI against the live stack', () => {
  it('logs in, triggers a run from the wizard and watches it finish', async () => {
    const countExampleRuns = async () =>
      (await call('GET', `/runs?projectId=${project.id}&limit=200`, { token: testerToken })).data.runs.filter((r) => r.targetUrl === EXAMPLE).length;
    const before = await countExampleRuns();
    const browser = await chromium.launch();
    try {
      const page = await browser.newPage();
      await page.goto(`${WEB}/login`);
      await page.getByLabel('Email').fill(TESTER.email);
      await page.getByLabel('Password').fill(TESTER.password);
      await page.getByRole('button', { name: 'Sign in', exact: true }).click();
      await page.getByTestId('role-indicator').waitFor();
      expect(await page.getByTestId('role-indicator').textContent()).toBe('TESTER');

      await page.getByRole('link', { name: /Projects/ }).click();
      const card = page.locator('[data-testid="project-card"]', { hasText: project.name });
      await card.locator('li', { hasText: EXAMPLE }).getByRole('button', { name: 'Run' }).click();
      await page.getByRole('button', { name: 'Start run' }).dblclick(); // double-click must not duplicate
      await page.waitForURL(/\/runs\/[a-f0-9]{24}$/);
      await page.locator('[data-testid="run-status"]', { hasText: 'SUCCEEDED' }).waitFor({ timeout: 120_000 });
      await page.getByTestId('finding-row').first().waitFor();

      const download = page.waitForEvent('download');
      await page.getByRole('button', { name: /Download JSON Report/ }).click();
      expect((await download).suggestedFilename()).toMatch(/^assurance-report-.+\.json$/);

      expect(await countExampleRuns()).toBe(before + 1); // double-click deduped by idempotencyKey
    } finally {
      await browser.close();
    }
  });
});

