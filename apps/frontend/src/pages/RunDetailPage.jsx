/**
 * [PARTH] Live run view: polls GET /api/runs/:id every 2s while QUEUED or RUNNING,
 * shows the execution timeline, worker logs and findings, and offers Cancel + export.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Ban, HeartPulse, RefreshCw, Terminal } from 'lucide-react';
import { ACTIVE_STATUSES, Reliability, RunStatus, isTerminalStatus } from '@assurance/shared';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import FindingsTable from '../components/FindingsTable.jsx';
import RunStatusBadge from '../components/RunStatusBadge.jsx';
import { SeverityMini } from '../components/RunsTable.jsx';
import { Button, Card, ErrorAlert, Spinner, duration, timeAgo } from '../components/ui.jsx';

const DOT = {
  [RunStatus.QUEUED]: 'bg-slate-400',
  [RunStatus.RUNNING]: 'bg-indigo-500',
  [RunStatus.SUCCEEDED]: 'bg-emerald-500',
  [RunStatus.FAILED]: 'bg-red-500',
  [RunStatus.CANCELLED]: 'bg-amber-500',
};
const LOG_COLOR = { info: 'text-slate-300', warn: 'text-amber-300', error: 'text-red-400' };

export default function RunDetailPage() {
  const { id } = useParams();
  const { canRun } = useAuth();
  const [run, setRun] = useState(null);
  const [error, setError] = useState(null);
  const [cancelling, setCancelling] = useState(false);
  const [tab, setTab] = useState('findings');
  const [, forceTick] = useState(0);
  const logRef = useRef(null);

  const fetchRun = useCallback(async () => {
    try {
      const { run: r } = await api.getRun(id);
      setRun(r);
      setError(null);
      return r;
    } catch (err) {
      setError(err);
      return null;
    }
  }, [id]);

  // Poll every 2 seconds while the run is QUEUED or RUNNING.
  useEffect(() => {
    let timer;
    let alive = true;
    const loop = async () => {
      const r = await fetchRun();
      if (alive && r && ACTIVE_STATUSES.includes(r.status)) timer = setTimeout(loop, Reliability.UI_POLL_INTERVAL_MS);
    };
    loop();
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [fetchRun]);

  // Re-render each second so the live duration counter moves.
  const live = run && !isTerminalStatus(run.status);
  useEffect(() => {
    if (!live) return;
    const t = setInterval(() => forceTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [live]);

  useEffect(() => {
    if (tab === 'logs' && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [run?.logs?.length, tab]);

  async function cancel() {
    setCancelling(true);
    try {
      setRun((await api.cancelRun(id)).run);
      // Running runs are cancelled cooperatively by the worker — resume polling.
      setTimeout(fetchRun, Reliability.UI_POLL_INTERVAL_MS);
    } catch (err) {
      setError(err);
    } finally {
      setCancelling(false);
    }
  }

  if (!run && !error) return <Spinner label="Loading run…" />;
  if (!run) return <ErrorAlert error={error} />;

  return (
    <div className="space-y-6">
      <Link to="/runs" className="inline-flex items-center gap-1 text-sm text-slate-500 hover:text-slate-800">
        <ArrowLeft className="h-4 w-4" /> All runs
      </Link>

      <Card className="p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3">
              <RunStatusBadge status={run.status} cancelRequested={run.cancelRequested} />
              <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs font-semibold text-slate-600">{run.adapterType}</span>
              {live && (
                <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                  <RefreshCw className="h-3 w-3 animate-spin" /> live · polling every 2s
                </span>
              )}
            </div>
            <h1 className="mt-2 truncate font-mono text-lg font-semibold text-slate-800">{run.targetUrl}</h1>
            <p className="text-sm text-slate-500">
              {run.projectName} · run <span className="font-mono">{run.id}</span>
            </p>
          </div>
          <div className="flex gap-2">
            {canRun && live && (
              <Button variant="danger" onClick={cancel} loading={cancelling} disabled={run.cancelRequested}>
                <Ban className="h-4 w-4" /> {run.cancelRequested ? 'Cancelling…' : 'Cancel run'}
              </Button>
            )}
          </div>
        </div>

        <dl className="mt-5 grid grid-cols-2 gap-4 border-t border-slate-100 pt-4 text-sm sm:grid-cols-5">
          <div>
            <dt className="text-xs text-slate-500">Created</dt>
            <dd className="font-medium" title={run.createdAt}>{timeAgo(run.createdAt)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Duration</dt>
            <dd className="font-medium tabular-nums">{duration(run.startedAt, run.finishedAt)}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Attempts</dt>
            <dd className="font-medium">{run.attemptCount}</dd>
          </div>
          <div>
            <dt className="flex items-center gap-1 text-xs text-slate-500">
              <HeartPulse className="h-3 w-3" /> Heartbeat
            </dt>
            <dd className="font-medium">{run.status === RunStatus.RUNNING ? timeAgo(run.heartbeatAt) : '—'}</dd>
          </div>
          <div>
            <dt className="text-xs text-slate-500">Findings</dt>
            <dd>
              <SeverityMini counts={run.severityCounts} />
            </dd>
          </div>
        </dl>
        {run.error && run.status !== RunStatus.SUCCEEDED && (
          <ErrorAlert className="mt-4" error={{ code: run.error.code, message: run.error.message }} />
        )}
        <ErrorAlert className="mt-4" error={error} />
      </Card>

      <div className="grid gap-6 lg:grid-cols-4">
        <Card className="p-5 lg:col-span-1">
          <h2 className="text-sm font-semibold text-slate-700">Execution timeline</h2>
          <ol className="relative mt-4 space-y-4 border-l border-slate-200 pl-5">
            {(run.timeline ?? []).map((t, i) => (
              <li key={i} className="relative">
                <span className={`absolute -left-[26px] top-1 h-3 w-3 rounded-full ring-4 ring-white ${DOT[t.status] ?? 'bg-slate-300'}`} />
                <div className="text-sm font-semibold text-slate-700">
                  {t.status}
                  {t.attempt ? <span className="ml-1 text-xs font-normal text-slate-400">attempt {t.attempt}</span> : null}
                </div>
                {t.note && <div className="text-xs text-slate-500">{t.note}</div>}
                <div className="text-[11px] text-slate-400">{new Date(t.at).toLocaleTimeString()}</div>
              </li>
            ))}
          </ol>
        </Card>

        <Card className="overflow-hidden lg:col-span-3">
          <div className="flex border-b border-slate-200 px-2" role="tablist">
            {[
              ['findings', `Findings (${run.findings?.length ?? 0})`],
              ['logs', `Worker logs (${run.logs?.length ?? 0})`],
              ['config', 'Configuration'],
            ].map(([key, label]) => (
              <button
                key={key}
                role="tab"
                aria-selected={tab === key}
                onClick={() => setTab(key)}
                className={`border-b-2 px-4 py-3 text-sm font-medium ${tab === key ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-500 hover:text-slate-800'}`}
              >
                {label}
              </button>
            ))}
          </div>
          {tab === 'findings' && <FindingsTable run={run} />}
          {tab === 'logs' && (
            <div ref={logRef} className="max-h-[480px] overflow-auto bg-slate-950 p-4 font-mono text-xs leading-relaxed">
              {(run.logs ?? []).length === 0 && (
                <div className="flex items-center gap-2 text-slate-500">
                  <Terminal className="h-4 w-4" /> Waiting for worker output…
                </div>
              )}
              {(run.logs ?? []).map((l, i) => (
                <div key={i} className={LOG_COLOR[l.level] ?? 'text-slate-300'}>
                  <span className="text-slate-500">{new Date(l.at).toLocaleTimeString()}</span> <span className="uppercase">{l.level.padEnd(5)}</span> {l.message}
                </div>
              ))}
            </div>
          )}
          {tab === 'config' && (
            <pre className="overflow-auto p-4 font-mono text-xs text-slate-700">
              {JSON.stringify({ adapterType: run.adapterType, targetUrl: run.targetUrl, idempotencyKey: run.idempotencyKey, config: run.config }, null, 2)}
            </pre>
          )}
        </Card>
      </div>
    </div>
  );
}
