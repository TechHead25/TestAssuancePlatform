/**
 * [PARTH] Filterable table of normalized findings: severity chips, category filter,
 * text search, expandable evidence blocks and one-click report export.
 */
import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Download, FileCode2, Search, ShieldCheck } from 'lucide-react';
import { SEVERITY_ORDER, countBySeverity } from '@assurance/shared';
import { downloadHtmlReport, downloadJsonReport } from '../lib/report.js';
import { Button, EmptyState, SEVERITY_STYLES, SeverityBadge, inputClass } from './ui.jsx';

export default function FindingsTable({ run }) {
  const findings = run?.findings ?? [];
  const [active, setActive] = useState(() => new Set(SEVERITY_ORDER));
  const [category, setCategory] = useState('');
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState(() => new Set());

  const counts = useMemo(() => countBySeverity(findings), [findings]);
  const categories = useMemo(() => [...new Set(findings.map((f) => f.category))].sort(), [findings]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return findings
      .filter((f) => active.has(f.severity))
      .filter((f) => !category || f.category === category)
      .filter((f) => !q || `${f.title} ${f.location ?? ''} ${f.ruleId ?? ''} ${f.evidence}`.toLowerCase().includes(q))
      .sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity));
  }, [findings, active, category, query]);

  const toggleSeverity = (s) => {
    const next = new Set(active);
    next.has(s) ? next.delete(s) : next.add(s);
    setActive(next);
  };
  const toggleRow = (id) => {
    const next = new Set(expanded);
    next.has(id) ? next.delete(id) : next.add(id);
    setExpanded(next);
  };

  return (
    <div>
      <div className="flex flex-col gap-3 border-b border-slate-200 p-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Severity filter">
          {SEVERITY_ORDER.map((s) => {
            const on = active.has(s);
            return (
              <button
                key={s}
                type="button"
                aria-pressed={on}
                onClick={() => toggleSeverity(s)}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${on ? 'border-slate-300 bg-white text-slate-800' : 'border-transparent bg-slate-100 text-slate-400 line-through'}`}
              >
                <span className={`h-2 w-2 rounded-full ${SEVERITY_STYLES[s].dot}`} />
                {s} <span className="tabular-nums text-slate-500">{counts[s]}</span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
            <input className={`${inputClass} w-48 pl-8`} placeholder="Search findings" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search findings" />
          </div>
          <select className={`${inputClass} w-auto`} value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Category filter">
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <Button variant="secondary" size="sm" onClick={() => downloadJsonReport(run)} disabled={!run}>
            <Download className="h-4 w-4" /> Download JSON Report
          </Button>
          <Button variant="secondary" size="sm" onClick={() => downloadHtmlReport(run)} disabled={!run}>
            <FileCode2 className="h-4 w-4" /> HTML
          </Button>
        </div>
      </div>

      {findings.length === 0 ? (
        <EmptyState icon={ShieldCheck} title="No findings yet">
          Findings appear here when the run completes.
        </EmptyState>
      ) : visible.length === 0 ? (
        <EmptyState icon={Search} title="No findings match the current filters" />
      ) : (
        <div className="overflow-x-auto">
          <table className="min-w-full text-sm">
            <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
              <tr>
                <th className="w-8 px-4 py-2" />
                <th className="px-2 py-2">Severity</th>
                <th className="px-2 py-2">Finding</th>
                <th className="px-2 py-2">Category</th>
                <th className="px-4 py-2">Tool</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {visible.map((f) => {
                const isOpen = expanded.has(f.id);
                return (
                  <Fragment key={f.id}>
                    <tr className="cursor-pointer hover:bg-slate-50" onClick={() => toggleRow(f.id)} data-testid="finding-row">
                      <td className="px-4 py-3 text-slate-400">{isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}</td>
                      <td className="px-2 py-3">
                        <SeverityBadge severity={f.severity} />
                      </td>
                      <td className="max-w-xl px-2 py-3">
                        <div className="font-medium text-slate-800">{f.title}</div>
                        {f.location && <div className="truncate font-mono text-xs text-slate-500">{f.location}</div>}
                      </td>
                      <td className="px-2 py-3 text-xs text-slate-600">{f.category}</td>
                      <td className="px-4 py-3 text-xs text-slate-600">{f.toolName}</td>
                    </tr>
                    {isOpen && (
                      <tr className="bg-slate-50/60">
                        <td />
                        <td colSpan={4} className="px-2 pb-4 pt-1">
                          <div className="grid gap-3 lg:grid-cols-2">
                            <div>
                              <div className="mb-1 text-xs font-semibold uppercase text-slate-500">Evidence</div>
                              <pre className="max-h-72 overflow-auto whitespace-pre-wrap rounded-lg bg-slate-900 p-3 font-mono text-xs text-slate-100">{f.evidence || '—'}</pre>
                            </div>
                            <div>
                              <div className="mb-1 text-xs font-semibold uppercase text-slate-500">Remediation</div>
                              <p className="whitespace-pre-wrap rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{f.remediation || '—'}</p>
                              {f.ruleId && (
                                <p className="mt-2 text-xs text-slate-500">
                                  Rule: <span className="font-mono">{f.ruleId}</span>
                                </p>
                              )}
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
