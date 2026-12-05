/** [PARTH] Compact run history table used by the dashboard and runs page. */
import { Link } from 'react-router-dom';
import { SEVERITY_ORDER } from '@assurance/shared';
import RunStatusBadge from './RunStatusBadge.jsx';
import { SEVERITY_STYLES, duration, timeAgo } from './ui.jsx';

export function SeverityMini({ counts }) {
  if (!counts?.total) return <span className="text-xs text-slate-400">—</span>;
  return (
    <div className="flex items-center gap-1.5">
      {SEVERITY_ORDER.filter((s) => counts[s]).map((s) => (
        <span key={s} className={`inline-flex min-w-[1.5rem] justify-center rounded px-1.5 py-0.5 text-[11px] font-bold ring-1 ring-inset ${SEVERITY_STYLES[s].badge}`} title={s}>
          {counts[s]}
        </span>
      ))}
    </div>
  );
}

export default function RunsTable({ runs }) {
  return (
    <div className="overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
          <tr>
            <th className="px-4 py-2">Status</th>
            <th className="px-2 py-2">Target</th>
            <th className="px-2 py-2">Engine</th>
            <th className="px-2 py-2">Findings</th>
            <th className="px-2 py-2">Duration</th>
            <th className="px-4 py-2">Created</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {runs.map((r) => (
            <tr key={r.id} className="hover:bg-slate-50">
              <td className="px-4 py-3">
                <Link to={`/runs/${r.id}`}>
                  <RunStatusBadge status={r.status} cancelRequested={r.cancelRequested} />
                </Link>
              </td>
              <td className="max-w-xs px-2 py-3">
                <Link to={`/runs/${r.id}`} className="block truncate font-medium text-slate-800 hover:text-indigo-600">
                  {r.targetUrl}
                </Link>
                <div className="truncate text-xs text-slate-500">{r.projectName}</div>
              </td>
              <td className="px-2 py-3 text-xs font-medium text-slate-600">{r.adapterType}</td>
              <td className="px-2 py-3">
                <SeverityMini counts={r.severityCounts} />
              </td>
              <td className="px-2 py-3 text-xs tabular-nums text-slate-600">{duration(r.startedAt, r.finishedAt)}</td>
              <td className="px-4 py-3 text-xs text-slate-500" title={r.createdAt}>
                {timeAgo(r.createdAt)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
