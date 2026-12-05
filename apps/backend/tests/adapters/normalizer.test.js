import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FindingCategory, Severity, isNormalizedFinding } from '@assurance/shared';
import {
  normalizeSemgrepReport,
  normalizeTrivyReport,
  securityHeaderFindings,
  httpErrorFinding,
} from '../../src/adapters/normalizer.js';
import { getAdapter, listAdapters, registerAdapter } from '../../src/adapters/registry.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(here, 'fixtures', name), 'utf8'));

describe('Trivy normalization', () => {
  const findings = normalizeTrivyReport(fixture('trivy-report.json'));

  it('produces contract-compliant findings', () => {
    expect(findings.every(isNormalizedFinding)).toBe(true);
  });

  it('maps vulnerabilities, failed misconfigurations and secrets (skips PASS)', () => {
    expect(findings).toHaveLength(5);
    const byCat = Object.groupBy(findings, (f) => f.category);
    expect(byCat[FindingCategory.VULNERABILITY]).toHaveLength(3);
    expect(byCat[FindingCategory.MISCONFIGURATION]).toHaveLength(1);
    expect(byCat[FindingCategory.SECRET]).toHaveLength(1);
  });

  it('keeps CVE ids, severity and remediation advice', () => {
    const cve = findings.find((f) => f.ruleId === 'CVE-2021-44906');
    expect(cve.severity).toBe(Severity.CRITICAL);
    expect(cve.remediation).toMatch(/Upgrade minimist from 1\.2\.5 to 1\.2\.6/);
    expect(cve.location).toContain('package-lock.json');
    const noFix = findings.find((f) => f.ruleId === 'CVE-2024-0001');
    expect(noFix.remediation).toMatch(/No fixed version/);
    const mis = findings.find((f) => f.category === FindingCategory.MISCONFIGURATION);
    expect(mis.remediation).toMatch(/USER/);
    expect(mis.location).toBe('Dockerfile:1');
  });

  it('tolerates empty / malformed reports', () => {
    expect(normalizeTrivyReport({})).toEqual([]);
    expect(normalizeTrivyReport(null)).toEqual([]);
  });
});

describe('Semgrep normalization', () => {
  const findings = normalizeSemgrepReport(fixture('semgrep-report.json'));
  it('maps rule ids, locations and severities', () => {
    expect(findings).toHaveLength(2);
    expect(findings.every(isNormalizedFinding)).toBe(true);
    expect(findings[0]).toMatchObject({ toolName: 'semgrep', severity: Severity.MEDIUM, location: 'routes/profile.js:42' });
    expect(findings[1].severity).toBe(Severity.HIGH); // ERROR -> HIGH
    expect(findings[1].remediation).toMatch(/Suggested fix/);
  });
});

describe('browser finding mappers', () => {
  it('flags missing security headers and plain HTTP', () => {
    const f = securityHeaderFindings({ url: 'http://site.test/', headers: { 'content-type': 'text/html', server: 'nginx/1.18.0' } });
    const ids = f.map((x) => x.ruleId);
    expect(ids).toEqual(expect.arrayContaining(['header:content-security-policy', 'header:x-content-type-options', 'header:server-version', 'transport:http']));
    expect(ids).not.toContain('header:strict-transport-security'); // HSTS only applies to https
  });
  it('accepts CSP frame-ancestors in place of X-Frame-Options', () => {
    const f = securityHeaderFindings({
      url: 'https://site.test/',
      headers: {
        'content-security-policy': "default-src 'self'; frame-ancestors 'none'",
        'strict-transport-security': 'max-age=1',
        'x-content-type-options': 'nosniff',
        'referrer-policy': 'no-referrer',
      },
    });
    expect(f).toEqual([]);
  });
  it('rates a failing main document as CRITICAL for 5xx', () => {
    expect(httpErrorFinding({ url: 'https://x.test', status: 502, isMain: true }).severity).toBe(Severity.CRITICAL);
    expect(httpErrorFinding({ url: 'https://x.test/a.png', status: 404, resourceType: 'image' }).severity).toBe(Severity.MEDIUM);
  });
});

describe('adapter registry', () => {
  it('returns adapters by type and rejects unknown types', () => {
    expect(listAdapters()).toEqual(expect.arrayContaining(['PLAYWRIGHT', 'TRIVY']));
    expect(getAdapter('TRIVY').type).toBe('TRIVY');
    expect(() => getAdapter('NOPE')).toThrow(/No adapter/);
  });
  it('allows plugging in new adapters', () => {
    registerAdapter('ECHO', () => ({ type: 'ECHO', execute: async () => [] }));
    expect(getAdapter('ECHO').type).toBe('ECHO');
  });
});
