/**
 * [AYUSHMAN] Functional browser check adapter (real headless Chromium).
 *
 * Captures: HTTP responses >= 400, uncaught page errors, console errors,
 * failed requests, broken images, broken anchors, and missing security headers.
 * Honours ctx.signal: the browser is closed the moment the run is cancelled.
 *
 * config: {
 *   navigationTimeoutMs?: number = 30000,
 *   waitUntil?: 'load'|'domcontentloaded'|'networkidle' = 'load',
 *   checkLinks?: boolean = true,
 *   maxLinks?: number = 25,
 *   checkSecurityHeaders?: boolean = true,
 *   checkAccessibility?: boolean = true,   (axe-core WCAG 2.x A/AA rules)
 *   checkCookies?: boolean = true,         (Secure / HttpOnly / SameSite on first-party cookies)
 *   checkTls?: boolean = true,             (certificate expiry, outdated protocol)
 * }
 */
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import {
  AdapterError,
  AdapterType,
  ErrorCode,
  FindingCategory,
  Severity,
  createAbortError,
  createNormalizedFinding,
} from '@assurance/shared';
import {
  brokenLinkFinding,
  consoleErrorFinding,
  cookieFindings,
  normalizeAxeResults,
  tlsFindings,
  httpErrorFinding,
  pageErrorFinding,
  requestFailedFinding,
  securityHeaderFindings,
} from './normalizer.js';

let axeSource;
async function loadAxe() {
  axeSource ??= await fs.readFile(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
  return axeSource;
}

const TRANSIENT_NET = /net::ERR_(CONNECTION_(RESET|REFUSED|CLOSED|TIMED_OUT)|TIMED_OUT|NETWORK_CHANGED|INTERNET_DISCONNECTED|NAME_NOT_RESOLVED|ADDRESS_UNREACHABLE)/;

async function defaultLaunch() {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch (err) {
    throw new AdapterError('Playwright is not installed', { code: ErrorCode.TOOL_NOT_INSTALLED, cause: err });
  }
  try {
    return await chromium.launch({ headless: true, args: ['--disable-dev-shm-usage'] });
  } catch (err) {
    const missing = /Executable doesn't exist|browserType.launch/i.test(err.message);
    throw new AdapterError(
      missing ? 'Chromium is not installed. Run: npm run browsers:install --workspace=apps/backend' : `Failed to launch Chromium: ${err.message}`,
      { code: missing ? ErrorCode.TOOL_NOT_INSTALLED : ErrorCode.ADAPTER_FAILED, transient: false, cause: err },
    );
  }
}

export class PlaywrightAdapter {
  type = AdapterType.PLAYWRIGHT;

  /** @param {{ launch?: () => Promise<import('playwright').Browser> }} [opts] */
  constructor({ launch = defaultLaunch } = {}) {
    this.launch = launch;
  }

  async execute({ targetUrl, config = {}, signal, log = () => {}, isUrlAllowed }) {
    const cfg = {
      navigationTimeoutMs: 30_000,
      waitUntil: 'load',
      checkLinks: true,
      maxLinks: 25,
      checkSecurityHeaders: true,
      checkAccessibility: true,
      checkCookies: true,
      checkTls: true,
      ...config,
    };
    if (signal?.aborted) throw createAbortError();

    const findings = [];
    const seen = new Set();
    const add = (key, f) => {
      if (seen.has(key)) return;
      seen.add(key);
      findings.push(f);
    };

    log('info', 'Launching headless Chromium');
    const browser = await this.launch();
    const onAbort = () => {
      log('warn', 'Abort signal received — closing browser');
      browser.close().catch(() => {});
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    try {
      const context = await browser.newContext({ ignoreHTTPSErrors: false, userAgent: 'AssuranceOrchestrator/1.0 (+Playwright)' });
      const page = await context.newPage();
      page.setDefaultNavigationTimeout(cfg.navigationTimeoutMs);

      // SSRF defence in depth: block navigations / redirects to private addresses.
      if (isUrlAllowed) {
        await page.route('**/*', async (route) => {
          const req = route.request();
          if (req.isNavigationRequest() && !(await isUrlAllowed(req.url()))) {
            add(`ssrf:${req.url()}`, createNormalizedFinding({
              toolName: 'playwright',
              category: FindingCategory.SECURITY_HEADER,
              severity: Severity.HIGH,
              ruleId: 'ssrf:redirect-blocked',
              title: 'Navigation to a private/internal address was blocked',
              location: req.url(),
              evidence: `The page attempted to navigate or redirect to ${req.url()}, which resolves to a blocked address range.`,
              remediation: 'Remove open redirects to internal hosts. The orchestrator blocked this request to prevent SSRF.',
            }));
            return route.abort('blockedbyclient');
          }
          return route.continue();
        });
      }

      const pageUrl = () => page.url() || targetUrl;
      page.on('response', (res) => {
        const status = res.status();
        if (status < 400) return;
        const req = res.request();
        const isMain = req.isNavigationRequest() && req.frame() === page.mainFrame();
        add(`http:${res.url()}`, httpErrorFinding({ url: res.url(), status, statusText: res.statusText(), resourceType: req.resourceType(), isMain }));
      });
      page.on('pageerror', (err) => add(`pageerror:${err.message}`, pageErrorFinding({ message: err.message, stack: err.stack, url: pageUrl() })));
      page.on('console', (msg) => {
        if (msg.type() !== 'error') return;
        const text = msg.text();
        // Failed resource loads are already reported via 'response'.
        if (/Failed to load resource: the server responded with a status of/.test(text)) return;
        add(`console:${text}`, consoleErrorFinding({ text, location: msg.location(), url: pageUrl() }));
      });
      page.on('requestfailed', (req) => {
        const failure = req.failure()?.errorText ?? '';
        if (/ERR_ABORTED|blockedbyclient|ERR_BLOCKED_BY_CLIENT/i.test(failure)) return;
        if (req.isNavigationRequest() && req.frame() === page.mainFrame()) return; // thrown by goto
        add(`reqfail:${req.url()}`, requestFailedFinding({ url: req.url(), failure, resourceType: req.resourceType(), foundOn: pageUrl() }));
      });

      log('info', `Navigating to ${targetUrl}`);
      const started = Date.now();
      let response;
      try {
        response = await page.goto(targetUrl, { waitUntil: cfg.waitUntil });
      } catch (err) {
        if (signal?.aborted) throw createAbortError();
        if (findings.some((f) => f.ruleId === 'ssrf:redirect-blocked')) return findings;
        const transient = TRANSIENT_NET.test(err.message) || /Timeout .* exceeded/i.test(err.message);
        throw new AdapterError(`Navigation failed: ${err.message.split('\n')[0]}`, {
          code: transient ? ErrorCode.TRANSIENT_ERROR : ErrorCode.ADAPTER_FAILED,
          transient,
          cause: err,
        });
      }
      const loadMs = Date.now() - started;
      const finalUrl = page.url();
      log('info', `Loaded ${finalUrl} → HTTP ${response?.status() ?? '?'} in ${loadMs} ms`);

      if (cfg.checkSecurityHeaders && response) {
        for (const f of securityHeaderFindings({ url: finalUrl, headers: await response.allHeaders() })) add(`hdr:${f.ruleId}`, f);
      }
      if (cfg.checkTls && response) {
        const details = await response.securityDetails().catch(() => null);
        for (const f of tlsFindings({ url: finalUrl, details })) add(`tls:${f.ruleId}`, f);
      }
      if (cfg.checkCookies) {
        for (const f of cookieFindings({ url: finalUrl, cookies: await context.cookies(finalUrl) })) add(`cookie:${f.title}`, f);
      }
      if (cfg.checkAccessibility) {
        try {
          // page.evaluate runs through the DevTools protocol, so the page's own CSP cannot block the injected script.
          await page.evaluate(await loadAxe());
          const results = await page.evaluate(() =>
            // eslint-disable-next-line no-undef
            window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'] }, resultTypes: ['violations'] }),
          );
          const a11y = normalizeAxeResults(results, finalUrl);
          for (const f of a11y) add(`a11y:${f.ruleId}`, f);
          log('info', `Accessibility (axe-core): ${a11y.length} WCAG rule(s) violated`);
        } catch (err) {
          if (signal?.aborted) throw createAbortError();
          log('warn', `Accessibility check skipped: ${err.message.split('\n')[0]}`);
        }
      }

      // Broken images on the rendered page.
      const brokenImages = await page.$$eval('img', (imgs) =>
        imgs.filter((i) => i.complete && i.naturalWidth === 0 && i.currentSrc).map((i) => i.currentSrc),
      );
      for (const src of brokenImages) add(`img:${src}`, brokenLinkFinding({ url: src, kind: 'image', foundOn: finalUrl, error: 'image failed to render' }));

      if (cfg.checkLinks) {
        const links = await page.$$eval('a[href]', (as) => [...new Set(as.map((a) => a.href))]);
        const httpLinks = links.filter((h) => /^https?:/i.test(h)).map((h) => h.split('#')[0]);
        const unique = [...new Set(httpLinks)].filter((h) => h !== finalUrl).slice(0, cfg.maxLinks);
        log('info', `Checking ${unique.length} of ${links.length} link(s)`);
        await Promise.all(
          unique.map(async (href) => {
            if (signal?.aborted) return;
            if (isUrlAllowed && !(await isUrlAllowed(href))) return; // never probe internal hosts
            try {
              let res = await context.request.head(href, { timeout: 10_000, maxRedirects: 5, failOnStatusCode: false });
              if (res.status() === 405 || res.status() === 501) {
                res = await context.request.get(href, { timeout: 10_000, maxRedirects: 5, failOnStatusCode: false });
              }
              if (res.status() >= 400 && ![401, 403, 429, 999].includes(res.status())) {
                add(`link:${href}`, brokenLinkFinding({ url: href, status: res.status(), foundOn: finalUrl }));
              }
            } catch (err) {
              if (!signal?.aborted) add(`link:${href}`, brokenLinkFinding({ url: href, error: err.message.split('\n')[0], foundOn: finalUrl }));
            }
          }),
        );
      }
      if (signal?.aborted) throw createAbortError();

      const title = await page.title().catch(() => '');
      findings.push(
        createNormalizedFinding({
          toolName: 'playwright',
          category: FindingCategory.FUNCTIONAL,
          severity: Severity.INFO,
          ruleId: 'summary',
          title: `Functional check completed: HTTP ${response?.status() ?? '?'} in ${loadMs} ms`,
          location: finalUrl,
          evidence: `Title: ${title || '(none)'}\nFinal URL: ${finalUrl}\nLoad time: ${loadMs} ms\nIssues found: ${findings.length}`,
          remediation: 'No action required — informational summary.',
        }),
      );
      return findings;
    } catch (err) {
      if (signal?.aborted) throw createAbortError();
      throw err;
    } finally {
      signal?.removeEventListener('abort', onAbort);
      await browser.close().catch(() => {});
    }
  }
}
