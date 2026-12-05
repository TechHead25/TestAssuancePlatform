/** [PARTH] Color-coded run status badge. */
import { Ban, CheckCircle2, Clock, Loader2, XCircle } from 'lucide-react';
import { RunStatus } from '@assurance/shared';

const STYLES = {
  [RunStatus.QUEUED]: { cls: 'bg-slate-100 text-slate-700 ring-slate-500/20', Icon: Clock },
  [RunStatus.RUNNING]: { cls: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20', Icon: Loader2, spin: true },
  [RunStatus.SUCCEEDED]: { cls: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20', Icon: CheckCircle2 },
  [RunStatus.FAILED]: { cls: 'bg-red-50 text-red-700 ring-red-600/20', Icon: XCircle },
  [RunStatus.CANCELLED]: { cls: 'bg-amber-50 text-amber-800 ring-amber-600/20', Icon: Ban },
};

export default function RunStatusBadge({ status, cancelRequested = false }) {
  const s = STYLES[status] ?? STYLES[RunStatus.QUEUED];
  const label = cancelRequested && status === RunStatus.RUNNING ? 'CANCELLING' : status;
  return (
    <span data-testid="run-status" className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold ring-1 ring-inset ${s.cls}`}>
      <s.Icon className={`h-3.5 w-3.5 ${s.spin ? 'animate-spin' : ''}`} />
      {label}
    </span>
  );
}
