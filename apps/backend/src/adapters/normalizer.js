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

// ---------------------------------------------------------------------------
// Gitleaks (secrets across git history)
// ---------------------------------------------------------------------------

/** @param {Array} report Gitleaks `--report-format json` output (run with --redact) */
export function normalizeGitleaksReport(report) {
  const leaks = Array.isArray(report) ? report : [];
  return leaks.map((l) => {
    const commit = l.Commit ? String(l.Commit).slice(0, 12) : '';
    return createNormalizedFinding({
      toolName: 'gitleaks',
      category: FindingCategory.SECRET,
      severity: Severity.HIGH,
      ruleId: l.RuleID,
      title: `Secret in git history: ${l.Description ?? l.RuleID}`,
      location: `${l.File ?? '?'}:${l.StartLine ?? '?'}${commit ? ` @ ${commit}` : ''}`,
      evidence: [
        l.Match ? `Match (redacted): ${String(l.Match).slice(0, 300)}` : '',
        commit ? `Commit: ${commit}${l.Date ? ` (${l.Date})` : ''}` : '',
        l.Author ? `Author: ${l.Author}` : '',
        l.Entropy ? `Entropy: ${Number(l.Entropy).toFixed(2)}` : '',
      ]
        .filter(Boolean)
        .join('\n'),
      remediation:
        'Treat the credential as compromised: revoke and rotate it now. Deleting the file is not enough because the secret stays in git history. ' +
        'Rewrite history (git filter-repo / BFG) if the repo is public, and load secrets from a secret manager or environment variables.',
      metadata: { fingerprint: l.Fingerprint, tags: l.Tags },
    });
  });
}

// ---------------------------------------------------------------------------
// axe-core accessibility (WCAG)
// ---------------------------------------------------------------------------

const AXE_SEVERITY = { critical: Severity.HIGH, serious: Severity.MEDIUM, moderate: Severity.LOW, minor: Severity.INFO };

/** @param {{ violations?: Array }} results axe.run() results; one finding per violated rule. */
export function normalizeAxeResults(results, url) {
  return (results?.violations ?? []).map((v) => {
    const nodes = v.nodes ?? [];
    const examples = nodes
      .slice(0, 3)
      .map((n) => `• ${[].concat(n.target ?? []).join(' ')}\n  ${String(n.html ?? '').slice(0, 200)}`)
      .join('\n');
    const wcag = (v.tags ?? []).filter((t) => /^wcag\d/.test(t)).join(', ');
    return createNormalizedFinding({
      toolName: 'axe-core',
      category: FindingCategory.ACCESSIBILITY,
      severity: AXE_SEVERITY[v.impact] ?? Severity.LOW,
      ruleId: `axe:${v.id}`,
      title: `Accessibility: ${v.help} (${nodes.length} element${nodes.length === 1 ? '' : 's'})`,
      location: url,
      evidence: [v.description, wcag ? `WCAG: ${wcag}` : '', `Impact: ${v.impact ?? 'unknown'}`, examples].filter(Boolean).join('\n'),
      remediation: `${nodes[0]?.failureSummary ?? v.help}${v.helpUrl ? `\n\nGuide: ${v.helpUrl}` : ''}`,
    });
  });
}

// ---------------------------------------------------------------------------
// Cookies and TLS
// ---------------------------------------------------------------------------

/** Flag first-party cookies missing Secure / HttpOnly / SameSite. */
export function cookieFindings({ url, cookies }) {
  const isHttps = url.startsWith('https:');
  let host = '';
  try {
    host = new URL(url).hostname;
  } catch {
    /* ignore */
  }
  const findings = [];
  for (const c of cookies ?? []) {
    const domain = String(c.domain ?? '').replace(/^\./, '');
    if (host && domain && !(host === domain || host.endsWith(`.${domain}`))) continue; // third-party
    const missing = [];
    if (isHttps && !c.secure) missing.push('Secure');
    if (!c.httpOnly) missing.push('HttpOnly');
    if (!c.sameSite || c.sameSite === 'None') missing.push(c.sameSite === 'None' ? 'SameSite (set to None)' : 'SameSite');
    if (!missing.length) continue;
    findings.push(
      createNormalizedFinding({
        toolName: 'playwright',
        category: FindingCategory.SECURITY_HEADER,
        severity: missing.includes('Secure') ? Severity.MEDIUM : Severity.LOW,
        ruleId: 'cookie:flags',
        title: `Cookie "${c.name}" is missing ${missing.join(', ')}`,
        location: url,
        evidence: `Cookie: ${c.name}\nDomain: ${c.domain}  Path: ${c.path}\nSecure: ${c.secure}  HttpOnly: ${c.httpOnly}  SameSite: ${c.sameSite ?? '(not set)'}`,
        remediation:
          'Set cookies with Secure (HTTPS only), HttpOnly (not readable by JavaScript, unless the script genuinely needs it) and SameSite=Lax or Strict to reduce session theft and CSRF risk.',
      }),
    );
  }
  return findings;
}

/**
 * Certificate expiry and protocol version from Playwright's response.securityDetails().
 * @param {{ url: string, details: { protocol?: string, subjectName?: string, issuer?: string, validFrom?: number, validTo?: number } | null, now?: number }} p
 */
export function tlsFindings({ url, details, now = Date.now() }) {
  if (!details || !url.startsWith('https:')) return [];
  const findings = [];
  const evidence = [
    `Subject: ${details.subjectName ?? '?'}`,
    `Issuer: ${details.issuer ?? '?'}`,
    `Protocol: ${details.protocol ?? '?'}`,
    details.validTo ? `Valid until: ${new Date(details.validTo * 1000).toISOString()}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  if (details.validTo) {
    const days = Math.floor((details.validTo * 1000 - now) / 86_400_000);
    if (days < 30) {
      findings.push(
        createNormalizedFinding({
          toolName: 'playwright',
          category: FindingCategory.TLS,
          severity: days < 0 ? Severity.CRITICAL : days < 14 ? Severity.HIGH : Severity.MEDIUM,
          ruleId: 'tls:cert-expiry',
          title: days < 0 ? 'TLS certificate has expired' : `TLS certificate expires in ${days} day(s)`,
          location: url,
          evidence,
          remediation: 'Renew the certificate and automate renewal (e.g. ACME / Let\'s Encrypt with auto-renew).',
        }),
      );
    }
  }
  if (/TLS 1\.[01]\b|SSL/i.test(details.protocol ?? '')) {
    findings.push(
      createNormalizedFinding({
        toolName: 'playwright',
        category: FindingCategory.TLS,
        severity: Severity.MEDIUM,
        ruleId: 'tls:old-protocol',
        title: `Outdated TLS protocol negotiated: ${details.protocol}`,
        location: url,
        evidence,
        remediation: 'Disable TLS 1.0/1.1 on the server and allow only TLS 1.2 and 1.3.',
      }),
    );
  }
  return findings;
}
