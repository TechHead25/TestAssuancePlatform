/** [PARTH] Run history with project / status filters. */
import { useCallback, useEffect, useState } from 'react';
import { ListChecks, Play } from 'lucide-react';
import { ACTIVE_STATUSES, RunStatus } from '@assurance/shared';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import RunsTable from '../components/RunsTable.jsx';
import TriggerRunModal from '../components/TriggerRunModal.jsx';
import { Button, Card, EmptyState, ErrorAlert, Spinner, inputClass } from '../components/ui.jsx';

export default function RunsPage() {
  const { canRun } = useAuth();
  const [runs, setRuns] = useState(null);
  const [projects, setProjects] = useState([]);
  const [filters, setFilters] = useState({ projectId: '', status: '' });
  const [error, setError] = useState(null);
  const [modal, setModal] = useState(false);

  const load = useCallback(async () => {
    try {
      setRuns((await api.listRuns({ ...filters, limit: 100 })).runs);
      setError(null);
    } catch (err) {
      setError(err);
    }
  }, [filters]);

  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    api.listProjects().then((r) => setProjects(r.projects)).catch(() => {});
  }, []);

  const hasActive = runs?.some((r) => ACTIVE_STATUSES.includes(r.status));
  useEffect(() => {
    if (!hasActive) return;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [hasActive, load]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Test Runs</h1>
          <p className="text-sm text-slate-500">Every execution, newest first. Active runs refresh automatically.</p>
        </div>
        {canRun && (
          <Button onClick={() => setModal(true)} disabled={!projects.some((p) => p.targets.length)}>
            <Play className="h-4 w-4" /> New test run
          </Button>
        )}
      </div>
      <ErrorAlert error={error} />
      <Card>
        <div className="flex flex-wrap gap-2 border-b border-slate-200 p-4">
          <select className={`${inputClass} w-auto`} value={filters.projectId} onChange={(e) => setFilters({ ...filters, projectId: e.target.value })} aria-label="Project filter">
            <option value="">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>
          <select className={`${inputClass} w-auto`} value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} aria-label="Status filter">
            <option value="">All statuses</option>
            {Object.values(RunStatus).map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </div>
        {!runs ? <Spinner /> : runs.length ? <RunsTable runs={runs} /> : <EmptyState icon={ListChecks} title="No runs match these filters" />}
      </Card>
      <TriggerRunModal open={modal} onClose={() => setModal(false)} projects={projects.filter((p) => p.targets.length)} />
    </div>
  );
}
