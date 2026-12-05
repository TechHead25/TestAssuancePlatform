#!/usr/bin/env node
/**
 * [AYUSHMAN] Standalone adapter runner — no Express, Redis or React required.
 *
 *   node src/adapters/cli.js PLAYWRIGHT https://example.com
 *   node src/adapters/cli.js TRIVY https://github.com/OWASP/NodeGoat '{"scanType":"repo"}'
 *   node src/adapters/cli.js --fixture trivy tests/adapters/fixtures/trivy-report.json
 *   node src/adapters/cli.js --fixture semgrep tests/adapters/fixtures/semgrep-report.json
 *
 * Ctrl+C aborts the run through the AbortSignal (browser closed / process killed).
 */
import fs from 'node:fs/promises';
import { SEVERITY_ORDER, countBySeverity } from '@assurance/shared';
import { getAdapter } from './registry.js';
import { normalizeSemgrepReport, normalizeTrivyReport } from './normalizer.js';

function printSummary(findings) {
  const counts = countBySeverity(findings);
  console.log('\nSeverity summary:', SEVERITY_ORDER.map((s) => `${s}=${counts[s]}`).join('  '), `total=${counts.total}`);
  for (const f of findings) console.log(`  [${f.severity.padEnd(8)}] ${f.category.padEnd(16)} ${f.title}`);
}

async function main() {
  const [a, b, c] = process.argv.slice(2);
  if (!a) {
    console.log('Usage: cli.js <PLAYWRIGHT|TRIVY> <url> [configJson] | --fixture <trivy|semgrep> <file>');
    process.exit(2);
  }
  if (a === '--fixture') {
    const raw = JSON.parse(await fs.readFile(c, 'utf8'));
    const findings = b === 'semgrep' ? normalizeSemgrepReport(raw) : normalizeTrivyReport(raw);
    printSummary(findings);
    if (process.argv.includes('--json')) console.log(JSON.stringify(findings, null, 2));
    return;
  }
  const controller = new AbortController();
  process.on('SIGINT', () => {
    console.log('\nAborting…');
    controller.abort('CANCELLED');
  });
  const adapter = getAdapter(a.toUpperCase());
  const findings = await adapter.execute({
    runId: 'cli',
    targetUrl: b,
    config: c ? JSON.parse(c) : {},
    signal: controller.signal,
    log: (level, msg) => console.log(`[${level}] ${msg}`),
  });
  printSummary(findings);
  if (process.argv.includes('--json')) console.log(JSON.stringify(findings, null, 2));
}

main().catch((err) => {
  console.error(`${err.name}: ${err.message}`);
  process.exit(1);
});
