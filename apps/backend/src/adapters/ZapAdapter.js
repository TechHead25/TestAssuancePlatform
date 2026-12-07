/**
 * [AYUSHMAN] OWASP ZAP web vulnerability scan (DAST) through ZAP's REST API.
 *
 * ZAP runs as its own container (compose service "zap", profile "zap"); this adapter drives it.
 *
 * config: {
 *   mode?: 'baseline' | 'full'   baseline (default) = spider + passive checks, no attack traffic.
 *                                full = baseline + ACTIVE attack scan (SQLi, XSS, path traversal…).
 *   spiderMinutes?: number       crawl time limit (default 2, max 5)
 *   activeMinutes?: number       active scan time limit (default 5, max 10; full mode only)
 *   confirmOwnership: true       required for mode 'full'
 * }
 *
 * Safety: crawling is limited to the target URL's subtree, private / internal hosts are excluded
 * from spidering and attacking, and the ZAP container sits on its own network with no route to the
 * database or Redis. One scan at a time per worker (ZAP keeps a single session).
 */
import {
  AdapterError,
  AdapterType,
  ErrorCode,
  FindingCategory,
  Severity,
  createAbortError,
  createNormalizedFinding,
} from '@assurance/shared';

export const ZAP_LIMITS = Object.freeze({ maxSpiderMinutes: 5, maxActiveMinutes: 10 });
const DOM_XSS_RULE = '40026';

// Never crawl or attack loopback / private / metadata addresses or the stack's own services.
const EXCLUDE_REGEXES = [
  '^https?://(localhost|0\\.|127\\.|10\\.|169\\.254\\.|192\\.168\\.|172\\.(1[6-9]|2\\d|3[01])\\.|\\[).*',
  '^https?://(mongodb|redis|backend-api|worker|frontend|zap)([:/].*)?$',
];

const RISK = { High: Severity.HIGH, Medium: Severity.MEDIUM, Low: Severity.LOW, Informational: Severity.INFO };
const sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      reject(createAbortError());
    }, { once: true });
  });

// ZAP keeps one session, so scans in this process run one at a time.
let queue = Promise.resolve();
function exclusive(fn) {
  const run = queue.then(fn, fn);
  queue = run.catch(() => {});
  return run;
}

/** Group ZAP alerts (one per URL) into one finding per rule. Exported for tests. */
export function normalizeZapAlerts(alerts, targetUrl) {
  const groups = new Map();
  for (const a of alerts ?? []) {
    if (a.confidence === 'False Positive') continue;
    const key = a.alertRef || a.pluginId || a.alert;
    if (!groups.has(key)) groups.set(key, { first: a, urls: new Set(), evidence: [] });
    const g = groups.get(key);
    g.urls.add(`${a.method ?? 'GET'} ${a.url}${a.param ? ` (parameter: ${a.param})` : ''}`);
    if (a.evidence && g.evidence.length < 3) g.evidence.push(a.evidence);
    if (a.attack && g.evidence.length < 3) g.evidence.push(`Attack: ${a.attack}`);
  }
  const strip = (s) => String(s ?? '').replace(/<[^>]+>/g, '').trim();
  return [...groups.values()].map(({ first: a, urls, evidence }) => {
    const list = [...urls];
    return createNormalizedFinding({
      toolName: 'zap',
      category: FindingCategory.WEB_VULNERABILITY,
      severity: RISK[a.risk] ?? Severity.LOW,
      ruleId: `zap:${a.pluginId}`,
      title: `${a.alert ?? a.name}${list.length > 1 ? ` (${list.length} URLs)` : ''}`,
      location: list[0]?.replace(/^\w+ /, '') ?? targetUrl,
      evidence: [
        strip(a.description),
        `Risk: ${a.risk} · Confidence: ${a.confidence}${a.cweid && a.cweid !== '-1' ? ` · CWE-${a.cweid}` : ''}${a.wascid && a.wascid !== '-1' ? ` · WASC-${a.wascid}` : ''}`,
        evidence.length ? `Evidence:\n${evidence.map((e) => `  ${String(e).slice(0, 300)}`).join('\n')}` : '',
        `Affected (${list.length}):\n${list.slice(0, 10).map((u) => `  • ${u}`).join('\n')}${list.length > 10 ? `\n  … and ${list.length - 10} more` : ''}`,
      ]
        .filter(Boolean)
        .join('\n\n'),
      remediation: `${strip(a.solution) || 'Review the alert reference.'}${a.reference ? `\n\nReferences:\n${strip(a.reference)}` : ''}`,
      metadata: { pluginId: a.pluginId, cweid: a.cweid, confidence: a.confidence },
    });
  });
}

export class ZapAdapter {
  type = AdapterType.ZAP;

  /** @param {{ baseUrl?: string, apiKey?: string, fetchFn?: typeof fetch, pollMs?: number }} [opts] */
  constructor({ baseUrl = process.env.ZAP_URL || 'http://zap:8090', apiKey = process.env.ZAP_API_KEY || '', fetchFn = fetch, pollMs = 2000 } = {}) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.apiKey = apiKey;
    this.fetch = fetchFn;
    this.pollMs = pollMs;
  }

  async #api(path, params = {}, signal) {
    const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString();
    let res;
    try {
      res = await this.fetch(`${this.baseUrl}${path}${qs ? `?${qs}` : ''}`, {
        headers: { 'X-ZAP-API-Key': this.apiKey },
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(30_000)]) : AbortSignal.timeout(30_000),
      });
    } catch (err) {
      if (signal?.aborted) throw createAbortError();
      if (err?.name === 'TimeoutError') {
        throw new AdapterError(`OWASP ZAP did not respond to ${path} within 30 s (it may be overloaded).`, {
          code: ErrorCode.ADAPTER_FAILED,
          transient: true,
          cause: err,
        });
      }
      throw new AdapterError(`OWASP ZAP is not reachable at ${this.baseUrl}. Start it with: docker compose --profile zap up -d`, {
        code: ErrorCode.TOOL_NOT_INSTALLED,
        transient: false,
        cause: err,
      });
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body.code) {
      throw new AdapterError(`ZAP API ${path} failed: ${body.message ?? res.status}`, { code: ErrorCode.ADAPTER_FAILED, transient: res.status >= 500 });
    }
    return body;
  }

  async #waitFor(statusPath, scanId, label, signal, log) {
    let last = -1;
    let stalls = 0;
    for (;;) {
      let status;
      try {
        ({ status } = await this.#api(statusPath, { scanId }, signal));
        stalls = 0;
      } catch (err) {
        // ZAP's API can stall briefly while a scan is busy: retry a few polls before giving up.
        if (err.code !== ErrorCode.ADAPTER_FAILED || !err.transient || ++stalls > 3) throw err;
        log('warn', `${label}: ZAP is busy, waiting (${stalls}/3)`);
        continue;
      }
      const pct = Number(status);
      if (pct >= 100) return;
      if (pct >= last + 25) {
        log('info', `${label}: ${pct}%`);
        last = pct;
      }
      await sleep(this.pollMs, signal);
    }
  }

  execute(ctx) {
    return exclusive(() => this.#execute(ctx));
  }

  async #execute({ targetUrl, config = {}, signal, log = () => {} }) {
    const mode = config.mode === 'full' ? 'full' : 'baseline';
    if (mode === 'full' && config.confirmOwnership !== true) {
      throw new AdapterError('An active ZAP scan sends attack traffic: confirm you own the target or have written permission.', {
        code: ErrorCode.VALIDATION_ERROR,
      });
    }
    if (!/^https?:\/\//i.test(String(targetUrl))) throw new AdapterError('ZAP needs an http(s) URL', { code: ErrorCode.VALIDATION_ERROR });
    const spiderMinutes = Math.min(Math.max(Number.parseInt(config.spiderMinutes, 10) || 2, 1), ZAP_LIMITS.maxSpiderMinutes);
    const activeMinutes = Math.min(Math.max(Number.parseInt(config.activeMinutes, 10) || 5, 1), ZAP_LIMITS.maxActiveMinutes);

    const { version } = await this.#api('/JSON/core/view/version/', {}, signal);
    log('info', `OWASP ZAP ${version}: ${mode === 'full' ? 'FULL scan (passive + active attacks)' : 'baseline scan (passive, no attacks)'}`);
    await this.#api('/JSON/core/action/newSession/', { overwrite: 'true' }, signal);
    for (const regex of EXCLUDE_REGEXES) {
      await this.#api('/JSON/spider/action/excludeFromScan/', { regex }, signal);
      await this.#api('/JSON/ascan/action/excludeFromScan/', { regex }, signal);
    }
    await this.#api('/JSON/spider/action/setOptionMaxDuration/', { Integer: spiderMinutes }, signal);

    // Fetch the target once through ZAP: fails fast with a clear error when the site is down
    // (otherwise the spider "succeeds" with nothing fetched), and seeds the site tree for the active scan.
    try {
      await this.#api('/JSON/core/action/accessUrl/', { url: targetUrl, followRedirects: 'true' }, signal);
    } catch (err) {
      if (signal?.aborted) throw createAbortError();
      if (err.code === ErrorCode.TOOL_NOT_INSTALLED) throw err;
      throw new AdapterError(`ZAP could not reach ${targetUrl}: the site is down, blocking the scanner, or not reachable from this server.`, {
        code: ErrorCode.ADAPTER_FAILED,
        transient: false,
        cause: err,
      });
    }

    let spiderId;
    let ascanId;
    const stopAll = () => {
      if (spiderId != null) this.#api('/JSON/spider/action/stop/', { scanId: spiderId }).catch(() => {});
      if (ascanId != null) this.#api('/JSON/ascan/action/stop/', { scanId: ascanId }).catch(() => {});
    };
    signal?.addEventListener('abort', stopAll, { once: true });
    try {
      log('info', `Spidering ${targetUrl} (up to ${spiderMinutes} min, this URL's subtree only)`);
      ({ scan: spiderId } = await this.#api('/JSON/spider/action/scan/', { url: targetUrl, subtreeOnly: 'true', recurse: 'true', maxChildren: 50 }, signal));
      await this.#waitFor('/JSON/spider/view/status/', spiderId, 'Spider', signal, log);
      const { results = [] } = await this.#api('/JSON/spider/view/results/', { scanId: spiderId }, signal);
      log('info', `Spider found ${results.length} URL(s)`);

      if (mode === 'full') {
        await this.#api('/JSON/ascan/action/setOptionMaxScanDurationInMins/', { Integer: activeMinutes }, signal);
        // DOM XSS (40026) drives headless Firefox instances that can exhaust ZAP's memory and stall its API.
        await this.#api('/JSON/ascan/action/disableScanners/', { ids: DOM_XSS_RULE }, signal).catch(() => {});
        log('warn', `Starting ACTIVE scan (attack payloads) for up to ${activeMinutes} min`);
        ({ scan: ascanId } = await this.#api('/JSON/ascan/action/scan/', { url: targetUrl, recurse: 'true' }, signal));
        await this.#waitFor('/JSON/ascan/view/status/', ascanId, 'Active scan', signal, log);
      }

      // Let the passive scanner finish analysing everything that was fetched.
      for (let i = 0; i < 120; i += 1) {
        const { recordsToScan } = await this.#api('/JSON/pscan/view/recordsToScan/', {}, signal);
        if (Number(recordsToScan) === 0) break;
        await sleep(1000, signal);
      }

      const origin = new URL(targetUrl).origin;
      const alerts = [];
      for (let start = 0; ; start += 500) {
        const page = (await this.#api('/JSON/core/view/alerts/', { baseurl: origin, start, count: 500 }, signal)).alerts ?? [];
        alerts.push(...page);
        if (page.length < 500 || alerts.length >= 5000) break;
      }
      const findings = normalizeZapAlerts(alerts, targetUrl);
      log('info', `ZAP raised ${alerts.length} alert(s) → ${findings.length} distinct issue(s)`);
      findings.push(
        createNormalizedFinding({
          toolName: 'zap',
          category: FindingCategory.WEB_VULNERABILITY,
          severity: Severity.INFO,
          ruleId: 'summary',
          title: `ZAP ${mode} scan completed: ${results.length} URL(s) crawled, ${findings.length} issue type(s)`,
          location: targetUrl,
          evidence: `Mode: ${mode}\nURLs crawled: ${results.length}\nRaw alerts: ${alerts.length}\nZAP version: ${version}`,
          remediation: 'No action required — informational summary.',
        }),
      );
      return findings;
    } catch (err) {
      stopAll(); // never leave a spider or attack scan running after a failed run
      if (signal?.aborted) throw createAbortError();
      throw err;
    } finally {
      signal?.removeEventListener('abort', stopAll);
    }
  }
}
