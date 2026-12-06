import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FindingCategory, Severity, isNormalizedFinding } from '@assurance/shared';
import { TrivyAdapter } from '../../src/adapters/TrivyAdapter.js';
import { cookieFindings, normalizeAxeResults, normalizeGitleaksReport, tlsFindings } from '../../src/adapters/normalizer.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fakeCli = path.join(here, 'fixtures', 'fake-cli.js');

describe('Gitleaks', () => {
  it('clones with the requested depth, runs gitleaks redacted and normalizes the report', async () => {
    const calls = [];
    const spawnFn = (cmd, args, opts) => {
      calls.push({ cmd, args });
      return spawn(process.execPath, [fakeCli, cmd, ...args], opts);
    };
    const adapter = new TrivyAdapter({ spawn: spawnFn });
    const findings = await adapter.execute({
      targetUrl: 'https://github.com/example/shop',
      config: { scanner: 'gitleaks', gitDepth: 50 },
      signal: new AbortController().signal,
    });
    expect(calls.map((c) => c.cmd)).toEqual(['git', 'gitleaks']);
    expect(calls[0].args).toEqual(expect.arrayContaining(['clone', '--depth', '50', '--', 'https://github.com/example/shop']));
    expect(calls[1].args).toEqual(expect.arrayContaining(['git', '--redact', '--report-format', 'json']));
    expect(findings).toHaveLength(2);
    expect(findings.every(isNormalizedFinding)).toBe(true);
    expect(findings[0]).toMatchObject({ toolName: 'gitleaks', category: FindingCategory.SECRET, severity: Severity.HIGH });
    expect(findings[0].location).toBe('config/settings.js:12 @ 4f2a9c1e7b3d');
  });

  it('rejects option-injection in the repo URL', async () => {
    const adapter = new TrivyAdapter({ spawn: () => { throw new Error('must not spawn'); } });
    await expect(adapter.execute({ targetUrl: '--upload-pack=x', config: { scanner: 'gitleaks' } })).rejects.toThrow(/Invalid repository URL/);
  });

  it('treats an empty report as zero findings', () => {
    expect(normalizeGitleaksReport(null)).toEqual([]);
  });
});

describe('axe-core normalizer', () => {
  it('maps one finding per violated rule with impact-based severity', () => {
    const findings = normalizeAxeResults(
      {
        violations: [
          { id: 'image-alt', impact: 'critical', help: 'Images must have alternate text', description: 'd', helpUrl: 'https://dequeuniversity.com/rules/axe/image-alt', tags: ['wcag2a', 'wcag111'], nodes: [{ target: ['img'], html: '<img src=x>', failureSummary: 'Fix: add alt' }] },
          { id: 'color-contrast', impact: 'serious', help: 'Contrast', tags: ['wcag2aa'], nodes: [{}, {}] },
          { id: 'region', impact: 'moderate', help: 'Landmarks', nodes: [] },
          { id: 'x', impact: 'minor', help: 'Minor', nodes: [] },
        ],
      },
      'https://shop.test/',
    );
    expect(findings.map((f) => f.severity)).toEqual([Severity.HIGH, Severity.MEDIUM, Severity.LOW, Severity.INFO]);
    expect(findings[0]).toMatchObject({ toolName: 'axe-core', category: FindingCategory.ACCESSIBILITY, ruleId: 'axe:image-alt' });
    expect(findings[0].title).toContain('(1 element)');
    expect(findings[1].title).toContain('(2 elements)');
    expect(findings[0].remediation).toContain('dequeuniversity.com');
  });
});

describe('cookie checks', () => {
  it('flags first-party cookies missing flags and ignores third-party ones', () => {
    const findings = cookieFindings({
      url: 'https://shop.test/cart',
      cookies: [
        { name: 'sid', domain: 'shop.test', path: '/', secure: false, httpOnly: false, sameSite: 'None' },
        { name: 'ok', domain: '.shop.test', path: '/', secure: true, httpOnly: true, sameSite: 'Lax' },
        { name: 'ads', domain: 'tracker.example', path: '/', secure: false, httpOnly: false },
      ],
    });
    expect(findings).toHaveLength(1);
    expect(findings[0].title).toBe('Cookie "sid" is missing Secure, HttpOnly, SameSite (set to None)');
    expect(findings[0].severity).toBe(Severity.MEDIUM);
  });

  it('does not require Secure on plain-HTTP pages', () => {
    const [f] = cookieFindings({ url: 'http://shop.test/', cookies: [{ name: 'a', domain: 'shop.test', secure: false, httpOnly: false, sameSite: 'Lax' }] });
    expect(f.title).toBe('Cookie "a" is missing HttpOnly');
    expect(f.severity).toBe(Severity.LOW);
  });
});

describe('TLS checks', () => {
  const now = Date.UTC(2026, 0, 1);
  const inDays = (d) => (now + d * 86_400_000) / 1000;
  it('grades certificate expiry', () => {
    const sev = (d) => tlsFindings({ url: 'https://a.test/', details: { protocol: 'TLS 1.3', validTo: inDays(d) }, now })[0]?.severity;
    expect(sev(90)).toBeUndefined();
    expect(sev(20)).toBe(Severity.MEDIUM);
    expect(sev(5)).toBe(Severity.HIGH);
    expect(sev(-1)).toBe(Severity.CRITICAL);
  });
  it('flags outdated protocols and skips plain HTTP', () => {
    expect(tlsFindings({ url: 'https://a.test/', details: { protocol: 'TLS 1.0', validTo: inDays(300) }, now })[0].ruleId).toBe('tls:old-protocol');
    expect(tlsFindings({ url: 'http://a.test/', details: { protocol: 'TLS 1.0' }, now })).toEqual([]);
  });
});
