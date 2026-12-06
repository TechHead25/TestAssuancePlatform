/**
 * [AYUSHMAN] Load / performance test adapter — spawns the real Grafana k6 CLI.
 *
 * config: {
 *   vus?: number            virtual users (default 5, hard cap 50)
 *   durationSec?: number    test length (default 30, hard cap 120)
 *   p95ThresholdMs?: number latency budget for the 95th percentile (default 1000)
 *   confirmOwnership: true  required: a load test against a site you don't own is a denial-of-service attempt
 * }
 *
 * Safety: hard caps on users and duration, one request per user per second (sleep 1), and
 * k6's own --blacklist-ip blocks private / metadata ranges so redirects can't reach internal hosts.
 */
import { spawn as nodeSpawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  AdapterError,
  AdapterType,
  ErrorCode,
  FindingCategory,
  Severity,
  createNormalizedFinding,
} from '@assurance/shared';
import { runCommand } from './TrivyAdapter.js';

export const K6_LIMITS = Object.freeze({ maxVus: 50, maxDurationSec: 120 });

// Mirrors the SSRF guard's blocked IPv4 ranges (middleware/ssrf.middleware.js) plus IPv6 equivalents.
// Do NOT add ::ffff:0:0/96 — Go (k6) matches IPv4 addresses against it, which blocks every IPv4 target.
const BLOCKED_RANGES = [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16', '172.16.0.0/12',
  '192.0.0.0/24', '192.168.0.0/16', '198.18.0.0/15', '224.0.0.0/4', '240.0.0.0/4',
  '::1/128', 'fc00::/7', 'fe80::/10',
];

const SCRIPT = `import http from 'k6/http';
import { check, sleep } from 'k6';
export const options = {
  vus: Number(__ENV.VUS),
  duration: __ENV.DURATION,
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<' + __ENV.P95],
  },
};
export default function () {
  const res = http.get(__ENV.TARGET, { headers: { 'User-Agent': 'AssuranceOrchestrator/1.0 (+k6 load test)' } });
  check(res, { 'status is below 400': (r) => r.status < 400 });
  sleep(1);
}
`;

const clampInt = (v, def, min, max) => Math.min(Math.max(Number.parseInt(v, 10) || def, min), max);
const ms = (v) => `${Math.round(Number(v) || 0)} ms`;

/** Turn a k6 --summary-export report into findings. Exported for tests. */
export function normalizeK6Summary(summary, { targetUrl, vus, durationSec, p95ThresholdMs }) {
  const m = summary?.metrics ?? {};
  const dur = m.http_req_duration ?? {};
  const failRate = Number(m.http_req_failed?.value ?? 0);
  const reqs = m.http_reqs ?? {};
  const checks = m.checks ?? {};
  const p95 = Number(dur['p(95)'] ?? 0);
  const stats = [
    `Load: ${vus} virtual user(s) for ${durationSec}s against ${targetUrl}`,
    `Requests: ${reqs.count ?? 0} (${Number(reqs.rate ?? 0).toFixed(1)}/s)`,
    `Latency: avg ${ms(dur.avg)} · median ${ms(dur.med)} · p90 ${ms(dur['p(90)'])} · p95 ${ms(p95)} · max ${ms(dur.max)}`,
    `Error rate: ${(failRate * 100).toFixed(2)}% · checks passed: ${checks.passes ?? 0}, failed: ${checks.fails ?? 0}`,
  ].join('\n');

  const findings = [];
  if (failRate >= 0.01) {
    findings.push(
      createNormalizedFinding({
        toolName: 'k6',
        category: FindingCategory.PERFORMANCE,
        severity: failRate >= 0.05 ? Severity.HIGH : Severity.MEDIUM,
        ruleId: 'k6:error-rate',
        title: `${(failRate * 100).toFixed(1)}% of requests failed under load`,
        location: targetUrl,
        evidence: stats,
        remediation:
          'Check server logs for errors and timeouts at this load level: look for exhausted connection pools, rate limiting, ' +
          'crashing workers or upstream dependencies failing. Fix the bottleneck, then re-run the same load test.',
      }),
    );
  }
  if (p95 > p95ThresholdMs) {
    findings.push(
      createNormalizedFinding({
        toolName: 'k6',
        category: FindingCategory.PERFORMANCE,
        severity: p95 > p95ThresholdMs * 3 ? Severity.HIGH : Severity.MEDIUM,
        ruleId: 'k6:p95-latency',
        title: `Slow under load: p95 response time ${ms(p95)} (budget ${p95ThresholdMs} ms)`,
        location: targetUrl,
        evidence: stats,
        remediation:
          'Profile the slow path: add caching (CDN / HTTP cache headers / application cache), optimise database queries, ' +
          'enable compression, and scale out the service. Re-run to confirm p95 falls within budget.',
      }),
    );
  }
  findings.push(
    createNormalizedFinding({
      toolName: 'k6',
      category: FindingCategory.PERFORMANCE,
      severity: Severity.INFO,
      ruleId: 'summary',
      title: `Load test completed: ${reqs.count ?? 0} requests, p95 ${ms(p95)}, ${(failRate * 100).toFixed(1)}% errors`,
      location: targetUrl,
      evidence: stats,
      remediation: 'No action required — informational summary.',
    }),
  );
  return findings;
}

export class K6Adapter {
  type = AdapterType.K6;

  constructor({ k6Bin = process.env.K6_BIN || 'k6', spawn = nodeSpawn } = {}) {
    this.k6Bin = k6Bin;
    this.spawn = spawn;
  }

  async execute({ targetUrl, config = {}, signal, log = () => {} }) {
    if (config.confirmOwnership !== true) {
      throw new AdapterError('Load tests require confirming you own the target or have written permission to test it.', {
        code: ErrorCode.VALIDATION_ERROR,
      });
    }
    if (!/^https?:\/\//i.test(String(targetUrl))) throw new AdapterError('Load tests need an http(s) URL', { code: ErrorCode.VALIDATION_ERROR });
    const vus = clampInt(config.vus, 5, 1, K6_LIMITS.maxVus);
    const durationSec = clampInt(config.durationSec, 30, 5, K6_LIMITS.maxDurationSec);
    const p95ThresholdMs = clampInt(config.p95ThresholdMs, 1000, 50, 60_000);

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'assurance-k6-'));
    try {
      const scriptPath = path.join(dir, 'load-test.js');
      const summaryPath = path.join(dir, 'summary.json');
      await fs.writeFile(scriptPath, SCRIPT);
      const args = ['run', '--quiet', '--no-usage-report', '--summary-export', summaryPath];
      for (const range of BLOCKED_RANGES) args.push('--blacklist-ip', range);
      args.push(scriptPath);
      log('info', `Running k6: ${vus} virtual user(s) for ${durationSec}s, p95 budget ${p95ThresholdMs} ms`);
      // k6 exits 99 when thresholds are crossed — that is a result, not a failure.
      await runCommand(this.k6Bin, args, {
        signal,
        spawn: this.spawn,
        okExitCodes: [0, 99],
        env: { TARGET: targetUrl, VUS: String(vus), DURATION: `${durationSec}s`, P95: String(p95ThresholdMs), K6_NO_USAGE_REPORT: 'true' },
      });
      let summary;
      try {
        summary = JSON.parse(await fs.readFile(summaryPath, 'utf8'));
      } catch (err) {
        throw new AdapterError(`k6 did not produce a summary: ${err.message}`, { transient: false, cause: err });
      }
      const findings = normalizeK6Summary(summary, { targetUrl, vus, durationSec, p95ThresholdMs });
      log('info', findings.at(-1).title);
      return findings;
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
