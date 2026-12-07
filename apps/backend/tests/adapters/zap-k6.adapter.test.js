import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { ErrorCode, FindingCategory, Severity, isNormalizedFinding } from '@assurance/shared';
import { K6Adapter, normalizeK6Summary } from '../../src/adapters/K6Adapter.js';
import { ZapAdapter, normalizeZapAlerts } from '../../src/adapters/ZapAdapter.js';
import { getAdapter, listAdapters } from '../../src/adapters/registry.js';

const summary = (overrides = {}) => ({
  metrics: {
    http_req_duration: { avg: 120, med: 100, 'p(90)': 180, 'p(95)': 200, max: 900 },
    http_req_failed: { value: 0 },
    http_reqs: { count: 50, rate: 5 },
    checks: { passes: 50, fails: 0 },
    ...overrides,
  },
});
const opts = { targetUrl: 'https://shop.test/', vus: 5, durationSec: 10, p95ThresholdMs: 1000 };

describe('k6 summary normalizer', () => {
  it('reports only an INFO summary for a healthy run', () => {
    const findings = normalizeK6Summary(summary(), opts);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatchObject({ toolName: 'k6', category: FindingCategory.PERFORMANCE, severity: Severity.INFO, ruleId: 'summary' });
    expect(findings[0].evidence).toContain('p95 200 ms');
  });

  it('flags error rate and slow p95 with escalating severity', () => {
    const medium = normalizeK6Summary(summary({ http_req_failed: { value: 0.02 }, http_req_duration: { 'p(95)': 1500 } }), opts);
    expect(medium.map((f) => [f.ruleId, f.severity])).toEqual([
      ['k6:error-rate', Severity.MEDIUM],
      ['k6:p95-latency', Severity.MEDIUM],
      ['summary', Severity.INFO],
    ]);
    const high = normalizeK6Summary(summary({ http_req_failed: { value: 0.2 }, http_req_duration: { 'p(95)': 4000 } }), opts);
    expect(high.slice(0, 2).map((f) => f.severity)).toEqual([Severity.HIGH, Severity.HIGH]);
    expect(high.every(isNormalizedFinding)).toBe(true);
  });
});

describe('K6Adapter', () => {
  it('requires ownership confirmation and never spawns without it', async () => {
    const adapter = new K6Adapter({ spawn: () => { throw new Error('must not spawn'); } });
    await expect(adapter.execute({ targetUrl: 'https://shop.test/', config: {} })).rejects.toMatchObject({ code: ErrorCode.VALIDATION_ERROR });
  });

  it('caps load, blocks private IPs, accepts exit 99 and normalizes the summary', async () => {
    const calls = [];
    // Fake k6: writes a summary with a slow p95 to the --summary-export path and exits 99 (thresholds crossed).
    const fake = `
      const fs = require('fs');
      const a = process.argv.slice(1);
      fs.writeFileSync(a[a.indexOf('--summary-export') + 1], JSON.stringify({ metrics: {
        http_req_duration: { avg: 1500, med: 1400, 'p(95)': ${Number(5000)}, max: 6000 },
        http_req_failed: { value: 0 }, http_reqs: { count: 10, rate: 1 }, checks: { passes: 10, fails: 0 } } }));
      process.exit(99);`;
    const spawnFn = (cmd, args, o) => {
      calls.push({ cmd, args, env: o?.env });
      return spawn(process.execPath, ['-e', fake, '--', ...args], o);
    };
    const adapter = new K6Adapter({ spawn: spawnFn });
    const findings = await adapter.execute({
      targetUrl: 'https://shop.test/',
      config: { confirmOwnership: true, vus: 999, durationSec: 9999, p95ThresholdMs: 1000 },
      signal: new AbortController().signal,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual(expect.arrayContaining(['run', '--blacklist-ip', '10.0.0.0/8', '--blacklist-ip', '169.254.0.0/16']));
    expect(calls[0].args).not.toContain('::ffff:0:0/96'); // would block every IPv4 target in k6
    expect(calls[0].env).toMatchObject({ VUS: '50', DURATION: '120s', TARGET: 'https://shop.test/' });
    expect(findings.map((f) => f.ruleId)).toEqual(['k6:p95-latency', 'summary']);
    expect(findings[0].severity).toBe(Severity.HIGH);
  });
});

const alert = (o) => ({
  alert: 'Content Security Policy (CSP) Header Not Set',
  risk: 'Medium',
  confidence: 'High',
  pluginId: '10038',
  alertRef: '10038-1',
  cweid: '693',
  wascid: '15',
  method: 'GET',
  url: 'https://shop.test/',
  description: '<p>CSP is missing</p>',
  solution: '<p>Set the header</p>',
  reference: 'https://owasp.org',
  ...o,
});

describe('ZAP alert normalizer', () => {
  it('groups alerts per rule, maps risk, strips HTML and drops false positives', () => {
    const findings = normalizeZapAlerts(
      [
        alert({}),
        alert({ url: 'https://shop.test/cart' }),
        alert({ alert: 'SQL Injection', risk: 'High', pluginId: '40018', alertRef: '40018', url: 'https://shop.test/search', param: 'q', attack: "' OR 1=1" }),
        alert({ alert: 'Noise', risk: 'Low', pluginId: '1', alertRef: '1', confidence: 'False Positive' }),
        alert({ alert: 'Info', risk: 'Informational', pluginId: '2', alertRef: '2' }),
      ],
      'https://shop.test/',
    );
    expect(findings.map((f) => [f.ruleId, f.severity])).toEqual([
      ['zap:10038', Severity.MEDIUM],
      ['zap:40018', Severity.HIGH],
      ['zap:2', Severity.INFO],
    ]);
    expect(findings[0].title).toContain('(2 URLs)');
    expect(findings[0].evidence).toContain('CWE-693');
    expect(findings[0].evidence).not.toContain('<p>');
    expect(findings[0].remediation).toContain('Set the header');
    expect(findings[1].evidence).toContain('parameter: q');
    expect(findings[1].evidence).toContain("Attack: ' OR 1=1");
    expect(findings.every((f) => f.category === FindingCategory.WEB_VULNERABILITY && isNormalizedFinding(f))).toBe(true);
  });
});

/** Fake ZAP API that records calls; spider and active scan complete on the second status poll. */
function fakeZap({ alerts = [alert({})], unreachable = false, stallPolls = 0, failAlerts = false } = {}) {
  const calls = [];
  const polls = {};
  let stalls = 0;
  const fetchFn = async (url, init) => {
    const u = new URL(url);
    if (u.pathname === '/JSON/ascan/view/status/' && stalls < stallPolls) {
      stalls += 1;
      calls.push({ path: u.pathname, stalled: true });
      throw new DOMException('The operation timed out.', 'TimeoutError');
    }
    calls.push({ path: u.pathname, params: Object.fromEntries(u.searchParams), key: init.headers['X-ZAP-API-Key'] });
    const body = (() => {
      switch (u.pathname) {
        case '/JSON/core/view/version/': return { version: '2.17.1' };
        case '/JSON/core/action/accessUrl/':
          if (unreachable) return { code: 'internal_error', message: 'Internal Error' };
          return { accessUrl: [{ responseHeader: 'HTTP/1.1 200 OK' }] };
        case '/JSON/spider/action/scan/': return { scan: '1' };
        case '/JSON/ascan/action/scan/': return { scan: '7' };
        case '/JSON/spider/view/status/':
        case '/JSON/ascan/view/status/':
          polls[u.pathname] = (polls[u.pathname] ?? 0) + 1;
          return { status: polls[u.pathname] > 1 ? '100' : '40' };
        case '/JSON/spider/view/results/': return { results: ['https://shop.test/', 'https://shop.test/cart'] };
        case '/JSON/pscan/view/recordsToScan/': return { recordsToScan: '0' };
        case '/JSON/core/view/alerts/': if (failAlerts) return { code: 'internal_error', message: 'boom' }; return { alerts: Number(u.searchParams.get('start')) === 0 ? alerts : [] };
        default: return { Result: 'OK' };
      }
    })();
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { calls, fetchFn };
}

describe('ZapAdapter', () => {
  it('runs a baseline scan: new session, exclusions, subtree spider, no active scan', async () => {
    const zap = fakeZap();
    const adapter = new ZapAdapter({ baseUrl: 'http://zap:8090', apiKey: 'k', fetchFn: zap.fetchFn, pollMs: 1 });
    const findings = await adapter.execute({ targetUrl: 'https://shop.test/app/', config: { spiderMinutes: 99 } });
    const paths = zap.calls.map((c) => c.path);
    expect(paths).toContain('/JSON/core/action/newSession/');
    expect(paths.filter((p) => p.endsWith('/excludeFromScan/')).length).toBeGreaterThanOrEqual(4);
    expect(paths).not.toContain('/JSON/ascan/action/scan/');
    expect(zap.calls.find((c) => c.path === '/JSON/spider/action/setOptionMaxDuration/').params.Integer).toBe('5');
    expect(zap.calls.find((c) => c.path === '/JSON/spider/action/scan/').params).toMatchObject({ url: 'https://shop.test/app/', subtreeOnly: 'true' });
    expect(zap.calls.find((c) => c.path === '/JSON/core/view/alerts/').params.baseurl).toBe('https://shop.test');
    expect(zap.calls.every((c) => c.key === 'k')).toBe(true);
    expect(findings.map((f) => f.ruleId)).toEqual(['zap:10038', 'summary']);
    expect(findings[1].title).toContain('2 URL(s) crawled');
  });

  it('refuses an active scan without ownership confirmation, runs it with confirmation', async () => {
    const zap = fakeZap();
    const adapter = new ZapAdapter({ fetchFn: zap.fetchFn, pollMs: 1 });
    await expect(adapter.execute({ targetUrl: 'https://shop.test/', config: { mode: 'full' } })).rejects.toMatchObject({ code: ErrorCode.VALIDATION_ERROR });
    expect(zap.calls).toHaveLength(0);
    await adapter.execute({ targetUrl: 'https://shop.test/', config: { mode: 'full', confirmOwnership: true, activeMinutes: 3 } });
    expect(zap.calls.find((c) => c.path === '/JSON/ascan/action/setOptionMaxScanDurationInMins/').params.Integer).toBe('3');
    expect(zap.calls.some((c) => c.path === '/JSON/ascan/action/scan/')).toBe(true);
  });

  it('disables the browser-based DOM XSS rule and rides out short API stalls in a full scan', async () => {
    const zap = fakeZap({ stallPolls: 2 });
    const adapter = new ZapAdapter({ fetchFn: zap.fetchFn, pollMs: 1 });
    const findings = await adapter.execute({ targetUrl: 'https://shop.test/', config: { mode: 'full', confirmOwnership: true } });
    expect(zap.calls.find((c) => c.path === '/JSON/ascan/action/disableScanners/').params.ids).toBe('40026');
    expect(zap.calls.filter((c) => c.stalled)).toHaveLength(2);
    expect(findings.at(-1).ruleId).toBe('summary');
  });

  it('stops the spider and active scan when a run fails', async () => {
    const zap = fakeZap({ failAlerts: true });
    const adapter = new ZapAdapter({ fetchFn: zap.fetchFn, pollMs: 1 });
    await expect(adapter.execute({ targetUrl: 'https://shop.test/', config: { mode: 'full', confirmOwnership: true } })).rejects.toThrow(/boom/);
    await new Promise((r) => setTimeout(r, 10));
    const paths = zap.calls.map((c) => c.path);
    expect(paths).toContain('/JSON/spider/action/stop/');
    expect(paths).toContain('/JSON/ascan/action/stop/');
  });

  it('fails clearly, before spidering, when the target site is unreachable', async () => {
    const zap = fakeZap({ unreachable: true });
    const adapter = new ZapAdapter({ fetchFn: zap.fetchFn, pollMs: 1 });
    await expect(adapter.execute({ targetUrl: 'https://down.test/', config: {} })).rejects.toThrow(/could not reach https:\/\/down\.test\//);
    expect(zap.calls.some((c) => c.path === '/JSON/spider/action/scan/')).toBe(false);
  });

  it('reports TOOL_NOT_INSTALLED when ZAP is unreachable', async () => {
    const adapter = new ZapAdapter({ fetchFn: async () => { throw new TypeError('fetch failed'); } });
    await expect(adapter.execute({ targetUrl: 'https://shop.test/', config: {} })).rejects.toMatchObject({ code: ErrorCode.TOOL_NOT_INSTALLED });
  });

  it('serializes concurrent scans (single ZAP session)', async () => {
    const zap = fakeZap();
    const adapter = new ZapAdapter({ fetchFn: zap.fetchFn, pollMs: 1 });
    await Promise.all([
      adapter.execute({ targetUrl: 'https://a.test/', config: {} }),
      adapter.execute({ targetUrl: 'https://b.test/', config: {} }),
    ]);
    const sessions = zap.calls.map((c, i) => [c.path, i]).filter(([p]) => p === '/JSON/core/action/newSession/').map(([, i]) => i);
    const firstAlerts = zap.calls.findIndex((c) => c.path === '/JSON/core/view/alerts/');
    expect(sessions).toHaveLength(2);
    expect(firstAlerts).toBeLessThan(sessions[1]);
  });
});

describe('registry', () => {
  it('registers ZAP and K6', () => {
    expect(listAdapters()).toEqual(expect.arrayContaining(['ZAP', 'K6']));
    expect(getAdapter('ZAP').type).toBe('ZAP');
    expect(getAdapter('K6').type).toBe('K6');
  });
});
