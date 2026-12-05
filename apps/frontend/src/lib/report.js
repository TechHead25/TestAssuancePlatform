/** [PARTH] JSON and standalone HTML report export for a run. */
import { SEVERITY_ORDER, countBySeverity } from '@assurance/shared';

function download(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function buildJsonReport(run) {
  return {
    generatedAt: new Date().toISOString(),
    generator: 'Assurance Orchestrator',
    run: {
      id: run.id,
      project: run.projectName,
      targetUrl: run.targetUrl,
      adapterType: run.adapterType,
      status: run.status,
      attemptCount: run.attemptCount,
      createdAt: run.createdAt,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      error: run.error,
      config: run.config,
    },
    summary: countBySeverity(run.findings ?? []),
    findings: run.findings ?? [],
    timeline: run.timeline ?? [],
  };
}

export function downloadJsonReport(run) {
  download(`assurance-report-${run.id}.json`, JSON.stringify(buildJsonReport(run), null, 2), 'application/json');
}

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const SEV_COLORS = { CRITICAL: '#b91c1c', HIGH: '#ea580c', MEDIUM: '#ca8a04', LOW: '#2563eb', INFO: '#64748b' };

export function buildHtmlReport(run) {
  const counts = countBySeverity(run.findings ?? []);
  const sorted = [...(run.findings ?? [])].sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
  const rows = sorted
    .map(
      (f) => `<tr>
  <td><span class="sev" style="background:${SEV_COLORS[f.severity]}">${esc(f.severity)}</span></td>
  <td>${esc(f.category)}</td>
  <td><strong>${esc(f.title)}</strong>${f.location ? `<div class="loc">${esc(f.location)}</div>` : ''}
    <details><summary>Evidence &amp; remediation</summary><pre>${esc(f.evidence)}</pre><p><b>Remediation:</b> ${esc(f.remediation)}</p></details></td>
  <td>${esc(f.toolName)}</td>
</tr>`,
    )
    .join('\n');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Assurance report – ${esc(run.targetUrl)}</title>
<style>
body{font-family:system-ui,Segoe UI,sans-serif;margin:32px;color:#0f172a;background:#f8fafc}
h1{margin:0 0 4px}.muted{color:#64748b}.cards{display:flex;gap:12px;flex-wrap:wrap;margin:20px 0}
.card{background:#fff;border:1px solid #e2e8f0;border-radius:10px;padding:12px 16px;min-width:110px}
.card b{display:block;font-size:24px}table{width:100%;border-collapse:collapse;background:#fff;border:1px solid #e2e8f0}
th,td{text-align:left;padding:10px;border-bottom:1px solid #e2e8f0;vertical-align:top;font-size:14px}
th{background:#f1f5f9}.sev{color:#fff;border-radius:6px;padding:2px 8px;font-size:12px;font-weight:600}
.loc{color:#64748b;font-size:12px;word-break:break-all}pre{white-space:pre-wrap;background:#0f172a;color:#e2e8f0;padding:10px;border-radius:8px;font-size:12px}
</style></head><body>
<h1>Assurance Report</h1>
<div class="muted">${esc(run.projectName ?? '')} · ${esc(run.targetUrl)} · ${esc(run.adapterType)} · status <b>${esc(run.status)}</b></div>
<div class="muted">Generated ${esc(new Date().toLocaleString())} · Run ${esc(run.id)}</div>
<div class="cards">${SEVERITY_ORDER.map((s) => `<div class="card"><b style="color:${SEV_COLORS[s]}">${counts[s]}</b>${s}</div>`).join('')}
<div class="card"><b>${counts.total}</b>TOTAL</div></div>
<table><thead><tr><th>Severity</th><th>Category</th><th>Finding</th><th>Tool</th></tr></thead><tbody>
${rows || '<tr><td colspan="4">No findings.</td></tr>'}
</tbody></table></body></html>`;
}

export function downloadHtmlReport(run) {
  download(`assurance-report-${run.id}.html`, buildHtmlReport(run), 'text/html');
}
