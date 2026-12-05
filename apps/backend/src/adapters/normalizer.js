/**
 * [AYUSHMAN] Unified finding normalizer: translates heterogeneous tool output
 * (Trivy JSON, Semgrep JSON, Playwright browser events) into the single
 * NormalizedFinding schema from packages/shared/src/adapter.contract.js.
 */
import { FindingCategory, Severity, createNormalizedFinding, normalizeSeverity } from '@assurance/shared';

// ---------------------------------------------------------------------------
// Trivy
// ---------------------------------------------------------------------------

function trivyVulnRemediation(v) {
  if (v.FixedVersion) return `Upgrade ${v.PkgName} from ${v.InstalledVersion} to ${v.FixedVersion} or later.`;
  return `No fixed version of ${v.PkgName} is available yet. Consider an alternative package, apply vendor mitigations, or accept the risk explicitly.`;
}

/** @param {Object} report Trivy `--format json` output */
export function normalizeTrivyReport(report) {
  const findings = [];
  const results = Array.isArray(report?.Results) ? report.Results : [];
  for (const r of results) {
    const target = r.Target ?? report.ArtifactName ?? 'unknown';
    for (const v of r.Vulnerabilities ?? []) {
      findings.push(
        createNormalizedFinding({
          toolName: 'trivy',
          category: FindingCategory.VULNERABILITY,
          severity: normalizeSeverity(v.Severity),
          ruleId: v.VulnerabilityID,
          title: `${v.VulnerabilityID}: ${v.Title ?? `${v.PkgName} vulnerability`}`,
          location: `${target} → ${v.PkgName}@${v.InstalledVersion}`,
          evidence: [
            `Package: ${v.PkgName} ${v.InstalledVersion}`,
            v.FixedVersion ? `Fixed in: ${v.FixedVersion}` : 'Fixed in: (no fix available)',
            v.Description ? `\n${v.Description}` : '',
            v.PrimaryURL ? `\nReference: ${v.PrimaryURL}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
          remediation: trivyVulnRemediation(v),
          metadata: { cvss: v.CVSS ?? undefined, references: (v.References ?? []).slice(0, 5) },
        }),
      );
    }
    for (const m of r.Misconfigurations ?? []) {
      if (m.Status && m.Status !== 'FAIL') continue;
      const line = m.CauseMetadata?.StartLine ? `:${m.CauseMetadata.StartLine}` : '';
      findings.push(
        createNormalizedFinding({
          toolName: 'trivy',
          category: FindingCategory.MISCONFIGURATION,
          severity: normalizeSeverity(m.Severity),
          ruleId: m.AVDID ?? m.ID,
          title: `${m.ID ?? m.AVDID}: ${m.Title}`,
          location: `${target}${line}`,
          evidence: [m.Message, m.Description, m.PrimaryURL ? `Reference: ${m.PrimaryURL}` : ''].filter(Boolean).join('\n\n'),
          remediation: m.Resolution ?? 'Review the configuration against the referenced benchmark.',
        }),
      );
    }
    for (const s of r.Secrets ?? []) {
      findings.push(
        createNormalizedFinding({
          toolName: 'trivy',
          category: FindingCategory.SECRET,
          severity: normalizeSeverity(s.Severity ?? 'HIGH'),
          ruleId: s.RuleID,
          title: `Exposed secret: ${s.Title ?? s.RuleID}`,
          location: `${target}:${s.StartLine ?? '?'}`,
          evidence: s.Match ?? '',
          remediation: 'Revoke and rotate the credential immediately, remove it from the source and history, and load it from a secret manager.',
        }),
      );
    }
  }
  return findings;
}

// ---------------------------------------------------------------------------
// Semgrep
// ---------------------------------------------------------------------------

/** @param {Object} report Semgrep `--json` output */
export function normalizeSemgrepReport(report) {
  const results = Array.isArray(report?.results) ? report.results : [];
  return results.map((r) => {
    const meta = r.extra?.metadata ?? {};
    const refs = [].concat(meta.references ?? []).slice(0, 3);
    const cwe = [].concat(meta.cwe ?? []).join(', ');
    // Semgrep's own scale is ERROR/WARNING/INFO; metadata.impact (HIGH/MEDIUM/LOW) is finer when present.
    const severity = meta.impact ? normalizeSeverity(meta.impact) : normalizeSeverity(r.extra?.severity);
    return createNormalizedFinding({
      toolName: 'semgrep',
      category: FindingCategory.CODE_ISSUE,
      severity,
      ruleId: r.check_id,
      title: r.extra?.message?.split('\n')[0]?.slice(0, 200) || r.check_id,
      location: `${r.path}:${r.start?.line ?? '?'}`,
      evidence: [r.extra?.lines, cwe ? `CWE: ${cwe}` : '', meta.owasp ? `OWASP: ${[].concat(meta.owasp).join(', ')}` : '']
        .filter(Boolean)
        .join('\n'),
      remediation:
        (r.extra?.fix ? `Suggested fix:\n${r.extra.fix}\n\n` : '') +
        (r.extra?.message ?? '') +
        (refs.length ? `\n\nReferences:\n${refs.join('\n')}` : ''),
    });
  });
}

// ---------------------------------------------------------------------------
// Playwright browser events
// ---------------------------------------------------------------------------

export function httpErrorFinding({ url, status, statusText, resourceType, isMain }) {
  const severity = isMain ? (status >= 500 ? Severity.CRITICAL : Severity.HIGH) : status >= 500 ? Severity.HIGH : Severity.MEDIUM;
  return createNormalizedFinding({
    toolName: 'playwright',
    category: FindingCategory.HTTP_ERROR,
    severity,
    title: `${isMain ? 'Page' : `${resourceType ?? 'Resource'}`} returned HTTP ${status}${statusText ? ` ${statusText}` : ''}`,
    location: url,
    evidence: `GET ${url}\n→ ${status} ${statusText ?? ''}\nResource type: ${resourceType ?? 'document'}`,
    remediation:
      status >= 500
        ? 'Investigate server logs for the failing endpoint; 5xx responses indicate an unhandled server error.'
        : 'Fix or remove the reference to this resource, or restore it on the server.',
  });
}

export function pageErrorFinding({ message, stack, url }) {
  return createNormalizedFinding({
    toolName: 'playwright',
    category: FindingCategory.JS_ERROR,
    severity: Severity.HIGH,
    title: `Uncaught JavaScript error: ${String(message).split('\n')[0].slice(0, 160)}`,
    location: url,
    evidence: stack || message,
    remediation: 'Reproduce in the browser devtools, fix the thrown exception and add error handling around the failing code path.',
  });
}

export function consoleErrorFinding({ text, location, url }) {
  const where = location?.url ? `${location.url}:${location.lineNumber ?? 0}` : url;
  return createNormalizedFinding({
    toolName: 'playwright',
    category: FindingCategory.CONSOLE_ERROR,
    severity: Severity.MEDIUM,
    title: `Console error: ${String(text).slice(0, 160)}`,
    location: where,
    evidence: text,
    remediation: 'Resolve the logged error; console errors often signal failed requests or broken scripts that degrade UX.',
  });
}

export function brokenLinkFinding({ url, status, error, kind = 'link', foundOn }) {
  return createNormalizedFinding({
    toolName: 'playwright',
    category: FindingCategory.BROKEN_LINK,
    severity: kind === 'image' ? Severity.MEDIUM : Severity.LOW,
    title: `Broken ${kind}: ${url.slice(0, 160)}`,
    location: foundOn,
    evidence: status ? `${url} → HTTP ${status}` : `${url} → ${error ?? 'failed to load'}`,
    remediation: kind === 'image' ? 'Restore the image or update its src attribute.' : 'Update or remove the hyperlink.',
  });
}

export function requestFailedFinding({ url, failure, resourceType, foundOn }) {
  return createNormalizedFinding({
    toolName: 'playwright',
    category: FindingCategory.HTTP_ERROR,
    severity: Severity.MEDIUM,
    title: `${resourceType ?? 'Request'} failed to load: ${url.slice(0, 140)}`,
    location: foundOn,
    evidence: `${url}\n${failure ?? 'network error'}`,
    remediation: 'Check that the resource host is reachable and the URL is correct.',
  });
}

const SECURITY_HEADERS = [
  {
    name: 'content-security-policy',
    severity: Severity.MEDIUM,
    title: 'Missing Content-Security-Policy header',
    remediation: "Define a Content-Security-Policy (start with default-src 'self') to mitigate XSS and data injection.",
  },
  {
    name: 'strict-transport-security',
    severity: Severity.MEDIUM,
    httpsOnly: true,
    title: 'Missing Strict-Transport-Security header',
    remediation: 'Send Strict-Transport-Security: max-age=31536000; includeSubDomains to enforce HTTPS.',
  },
  {
    name: 'x-content-type-options',
    severity: Severity.LOW,
    title: 'Missing X-Content-Type-Options header',
    remediation: 'Send X-Content-Type-Options: nosniff.',
  },
  {
    name: 'x-frame-options',
    severity: Severity.LOW,
    title: 'Missing clickjacking protection (X-Frame-Options / frame-ancestors)',
    remediation: "Send X-Frame-Options: DENY or a CSP with frame-ancestors 'none'.",
    satisfiedBy: (h) => /frame-ancestors/i.test(h['content-security-policy'] ?? ''),
  },
  {
    name: 'referrer-policy',
    severity: Severity.INFO,
    title: 'Missing Referrer-Policy header',
    remediation: 'Send Referrer-Policy: strict-origin-when-cross-origin (or stricter).',
  },
];

/** Inspect the main document's response headers for common hardening headers. */
export function securityHeaderFindings({ url, headers }) {
  const h = Object.fromEntries(Object.entries(headers ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  const isHttps = url.startsWith('https:');
  const findings = [];
  for (const rule of SECURITY_HEADERS) {
    if (rule.httpsOnly && !isHttps) continue;
    if (h[rule.name] || rule.satisfiedBy?.(h)) continue;
    findings.push(
      createNormalizedFinding({
        toolName: 'playwright',
        category: FindingCategory.SECURITY_HEADER,
        severity: rule.severity,
        ruleId: `header:${rule.name}`,
        title: rule.title,
        location: url,
        evidence: `Response headers received:\n${Object.keys(h).sort().join('\n')}`,
        remediation: rule.remediation,
      }),
    );
  }
  if (h.server && /\d/.test(h.server)) {
    findings.push(
      createNormalizedFinding({
        toolName: 'playwright',
        category: FindingCategory.SECURITY_HEADER,
        severity: Severity.INFO,
        ruleId: 'header:server-version',
        title: 'Server header discloses software version',
        location: url,
        evidence: `Server: ${h.server}`,
        remediation: 'Remove version details from the Server header to reduce fingerprinting.',
      }),
    );
  }
  if (!isHttps) {
    findings.push(
      createNormalizedFinding({
        toolName: 'playwright',
        category: FindingCategory.SECURITY_HEADER,
        severity: Severity.MEDIUM,
        ruleId: 'transport:http',
        title: 'Page served over plain HTTP',
        location: url,
        evidence: `Final URL: ${url}`,
        remediation: 'Serve the site exclusively over HTTPS and redirect HTTP to HTTPS.',
      }),
    );
  }
  return findings;
}
