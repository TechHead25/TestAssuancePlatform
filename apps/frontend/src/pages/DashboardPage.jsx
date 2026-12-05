/** [PARTH] Summary metrics, severity distribution and recent run history. */
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, AlertTriangle, CheckCircle2, FolderKanban, ListChecks, Play } from 'lucide-react';
import { ACTIVE_STATUSES, RunStatus, SEVERITY_ORDER } from '@assurance/shared';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import RunsTable from '../components/RunsTable.jsx';
import TriggerRunModal from '../components/TriggerRunModal.jsx';
import { Button, Card, EmptyState, ErrorAlert, SEVERITY_STYLES, Spinner } from '../components/ui.jsx';

function Metric({ icon: Icon, label, value, tone = 'slate', sub }) {
  const tones = {
    slate: 'bg-slate-100 text-slate-600',
    indigo: 'bg-indigo-100 text-indigo-600',
    emerald: 'bg-emerald-100 text-emerald-600',
    red: 'bg-red-100 text-red-600',
  };
  return (
    <Card className="p-5">
      <div className="flex items-center justify-between">
        <span className="text-sm font-medium text-slate-500">{label}</span>
        <span className={`rounded-lg p-2 ${tones[tone]}`}>
          <Icon className="h-4 w-4" />
        </span>
      </div>
      <div className="mt-2 text-3xl font-bold tabular-nums">{value}</div>
      {sub && <div className="mt-1 text-xs text-slate-500">{sub}</div>}
    </Card>
  );
}

export default function DashboardPage() {
  const { canRun } = useAuth();
  const [stats, setStats] = useState(null);
  const [projects, setProjects] = useState([]);
  const [error, setError] = useState(null);
  const [modal, setModal] = useState(false);

  const load = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([api.getStats(), api.listProjects()]);
      setStats(s);
      setProjects(p.projects);
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Keep refreshing while anything is in flight.
  const active = stats ? ACTIVE_STATUSES.reduce((n, s) => n + (stats.runsByStatus[s] ?? 0), 0) : 0;
  useEffect(() => {
    if (!active) return;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [active, load]);

  if (!stats && !error) return <Spinner />;

  const sev = stats?.findingsBySeverity ?? { total: 0 };
  const finished = (stats?.runsByStatus.SUCCEEDED ?? 0) + (stats?.runsByStatus.FAILED ?? 0);
  const successRate = finished ? Math.round(((stats?.runsByStatus.SUCCEEDED ?? 0) / finished) * 100) : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Dashboard</h1>
          <p className="text-sm text-slate-500">Overview of projects, executions and findings.</p>
        </div>
        {canRun && (
          <Button onClick={() => setModal(true)} disabled={!projects.some((p) => p.targets.length)}>
            <Play className="h-4 w-4" /> New test run
          </Button>
        )}
      </div>
      <ErrorAlert error={error} />

      {stats && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <Metric icon={FolderKanban} label="Projects" value={stats.projects} tone="indigo" />
            <Metric icon={ListChecks} label="Total runs" value={stats.totalRuns} sub={successRate != null ? `${successRate}% success rate` : undefined} />
            <Metric icon={Activity} label="Active now" value={active} tone="emerald" sub={`${stats.runsByStatus.QUEUED} queued · ${stats.runsByStatus.RUNNING} running`} />
            <Metric icon={AlertTriangle} label="Critical + High" value={(sev.CRITICAL ?? 0) + (sev.HIGH ?? 0)} tone="red" sub={`${sev.total} findings total`} />
          </div>

          <div className="grid gap-4 lg:grid-cols-3">
            <Card className="p-5 lg:col-span-2">
              <h2 className="text-sm font-semibold text-slate-700">Findings by severity</h2>
              {sev.total ? (
                <>
                  <div className="mt-4 flex h-3 overflow-hidden rounded-full bg-slate-100">
                    {SEVERITY_ORDER.map((s) =>
                      sev[s] ? <div key={s} className={SEVERITY_STYLES[s].bar} style={{ width: `${(sev[s] / sev.total) * 100}%` }} title={`${s}: ${sev[s]}`} /> : null,
                    )}
                  </div>
                  <div className="mt-4 grid grid-cols-5 gap-2">
                    {SEVERITY_ORDER.map((s) => (
                      <div key={s}>
                        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500">
                          <span className={`h-2 w-2 rounded-full ${SEVERITY_STYLES[s].dot}`} /> {s}
                        </div>
                        <div className="text-xl font-bold tabular-nums">{sev[s]}</div>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="mt-4 text-sm text-slate-500">No findings recorded yet.</p>
              )}
            </Card>
            <Card className="p-5">
              <h2 className="text-sm font-semibold text-slate-700">Runs by status</h2>
              <ul className="mt-3 space-y-2">
                {Object.values(RunStatus).map((s) => (
                  <li key={s} className="flex items-center justify-between text-sm">
                    <span className="text-slate-600">{s}</span>
                    <span className="font-semibold tabular-nums">{stats.runsByStatus[s] ?? 0}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          <Card>
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3">
              <h2 className="text-sm font-semibold text-slate-700">Recent runs</h2>
              <Link to="/runs" className="text-sm font-medium text-indigo-600 hover:underline">
                View all
              </Link>
            </div>
            {stats.recentRuns.length ? (
              <RunsTable runs={stats.recentRuns} />
            ) : (
              <EmptyState icon={CheckCircle2} title="No runs yet">
                {projects.some((p) => p.targets.length) ? 'Click “New test run” to start your first execution.' : (
                  <>
                    Start by <Link to="/projects" className="text-indigo-600 hover:underline">registering a project and target</Link>.
                  </>
                )}
              </EmptyState>
            )}
          </Card>
        </>
      )}
      <TriggerRunModal open={modal} onClose={() => setModal(false)} projects={projects.filter((p) => p.targets.length)} />
    </div>
  );
}
