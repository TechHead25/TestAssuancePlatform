/**
 * Runs the real Playwright adapter against a local fixture site.
 * Skipped automatically when Chromium is not installed (npm run browsers:install).
 */
import http from 'node:http';
import fs from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FindingCategory, isNormalizedFinding } from '@assurance/shared';
import { PlaywrightAdapter } from '../../src/adapters/PlaywrightAdapter.js';

let chromiumAvailable = false;
try {
  const { chromium } = await import('playwright');
  chromiumAvailable = fs.existsSync(chromium.executablePath());
} catch {
  chromiumAvailable = false;
}

let server;
let base;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    if (req.url === '/') {
      res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': 'sid=abc123; Path=/' });
      res.end(`<!doctype html><html><head><title>Fixture Shop</title></head><body>
        <h1>Shop</h1>
        <img src="/missing.png" alt="broken">
        <a href="/ok">ok link</a>
        <a href="/gone">broken link</a>
        <script>console.error('payment widget failed to init');</script>
        <script>setTimeout(() => { throw new Error('Cannot read properties of undefined (reading cart)'); }, 0);</script>
      </body></html>`);
    } else if (req.url === '/ok') {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('ok');
    } else if (req.url === '/slow') {
      // never responds — used for cancellation
    } else {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  server.closeAllConnections?.();
  await new Promise((r) => server.close(r));
});

describe.skipIf(!chromiumAvailable)('PlaywrightAdapter (real Chromium)', () => {
  it('captures HTTP errors, JS errors, console errors, broken images/links and header issues', async () => {
    const adapter = new PlaywrightAdapter();
    const findings = await adapter.execute({
      runId: 't',
      targetUrl: `${base}/`,
      config: { waitUntil: 'load' },
      signal: new AbortController().signal,
    });
    expect(findings.every(isNormalizedFinding)).toBe(true);
    const cats = new Set(findings.map((f) => f.category));
    expect(cats).toContain(FindingCategory.HTTP_ERROR); // /missing.png 404
    expect(cats).toContain(FindingCategory.JS_ERROR);
    expect(cats).toContain(FindingCategory.CONSOLE_ERROR);
    expect(cats).toContain(FindingCategory.BROKEN_LINK); // /gone
    expect(cats).toContain(FindingCategory.SECURITY_HEADER);
    expect(cats).toContain(FindingCategory.ACCESSIBILITY); // <html> has no lang attribute
    expect(findings.some((f) => f.ruleId === 'axe:html-has-lang')).toBe(true);
    expect(findings.some((f) => f.ruleId === 'cookie:flags' && f.title.includes('"sid"'))).toBe(true);
    expect(findings.some((f) => f.title.includes('/gone'))).toBe(true);
    expect(findings.some((f) => f.title.includes('/ok'))).toBe(false);
    expect(findings.at(-1).ruleId).toBe('summary');
  });

  it('closes the browser immediately on abort', async () => {
    const adapter = new PlaywrightAdapter();
    const controller = new AbortController();
    const pending = adapter.execute({ targetUrl: `${base}/slow`, config: {}, signal: controller.signal });
    await new Promise((r) => setTimeout(r, 1500));
    const t0 = Date.now();
    controller.abort('CANCELLED');
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - t0).toBeLessThan(3000);
  });

  it('blocks navigation to disallowed hosts via isUrlAllowed', async () => {
    const adapter = new PlaywrightAdapter();
    const findings = await adapter.execute({
      targetUrl: `${base}/`,
      config: { checkLinks: false },
      signal: new AbortController().signal,
      isUrlAllowed: async () => false,
    });
    expect(findings.some((f) => f.ruleId === 'ssrf:redirect-blocked')).toBe(true);
  });
});
