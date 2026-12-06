import React, { useState, useEffect, useRef } from 'react';
import {
  PlaySquare,
  Plus,
  RefreshCw,
  Clock,
  Loader2,
  CheckCircle2,
  XCircle,
  Ban,
  AlertCircle,
  ExternalLink,
  X,
  Radio,
} from 'lucide-react';
import { TestRunDto, ProjectDto, TEST_RUN_STATUS } from '@assurance/shared';
import { fetchTestRuns, cancelTestRun, triggerTestRun } from '../api/runs.api.js';
import { fetchProjects } from '../api/projects.api.js';
import { LoadingSpinner } from '../components/common/LoadingSpinner.js';
import { ErrorAlert } from '../components/common/ErrorAlert.js';
import { EmptyState } from '../components/common/EmptyState.js';
import { useAuth } from '../context/AuthContext.js';

export const TestRunsPage: React.FC = () => {
  const { user } = useAuth();
  const [runs, setRuns] = useState<TestRunDto[]>([]);
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Trigger Run Modal state
  const [isTriggerModalOpen, setIsTriggerModalOpen] = useState<boolean>(false);
  const [selectedProjectId, setSelectedProjectId] = useState<string>('');
  const [targetUrlInput, setTargetUrlInput] = useState<string>('');
  const [branchInput, setBranchInput] = useState<string>('');
  const [commitShaInput, setCommitShaInput] = useState<string>('');
  const [triggerSubmitting, setTriggerSubmitting] = useState<boolean>(false);
  const [triggerError, setTriggerError] = useState<string | null>(null);

  const canMutate = user?.role === 'ADMIN' || user?.role === 'ENGINEER';
  const pollingRef = useRef<NodeJS.Timeout | null>(null);

  const loadData = async (silent: boolean = false) => {
    try {
      if (!silent) setLoading(true);
      setError(null);
      const [runsData, projectsData] = await Promise.all([
        fetchTestRuns(),
        fetchProjects(),
      ]);
      setRuns(runsData);
      setProjects(projectsData);
    } catch (err: unknown) {
      if (!silent) {
        const msg = err instanceof Error ? err.message : 'Failed to retrieve test runs';
        setError(msg);
      }
    } finally {
      if (!silent) setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  // Live Auto-Polling: Run polling while any test run is active (QUEUED or RUNNING)
  useEffect(() => {
    const hasActiveRuns = runs.some(
      (r) => r.status === TEST_RUN_STATUS.QUEUED || r.status === TEST_RUN_STATUS.RUNNING
    );

    if (hasActiveRuns) {
      pollingRef.current = setInterval(() => {
        loadData(true);
      }, 2500);
    } else {
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
        pollingRef.current = null;
      }
    }

    return () => {
      if (pollingRef.current) {
        clearInterval(pollingRef.current);
      }
    };
  }, [runs]);

  const handleCancel = async (runId: string) => {
    if (!window.confirm('Are you sure you want to cancel this test run?')) return;

    try {
      await cancelTestRun(runId, 'Cancelled via dashboard action');
      await loadData(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to cancel test run';
      setError(msg);
    }
  };

  const handleTriggerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProjectId) {
      setTriggerError('Please select a project');
      return;
    }

    try {
      setTriggerSubmitting(true);
      setTriggerError(null);

      await triggerTestRun(selectedProjectId, {
        targetUrl: targetUrlInput,
        targetBranch: branchInput || undefined,
        targetCommitSha: commitShaInput || undefined,
      });

      setIsTriggerModalOpen(false);
      setTargetUrlInput('');
      setBranchInput('');
      setCommitShaInput('');
      await loadData();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to trigger test run';
      setTriggerError(msg);
    } finally {
      setTriggerSubmitting(false);
    }
  };

  const selectedProject = projects.find((p) => p.id === selectedProjectId);

  const getStatusBadge = (status: string) => {
    switch (status) {
      case TEST_RUN_STATUS.QUEUED:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-amber-950/60 text-amber-300 border border-amber-800/60">
            <Clock className="w-3 h-3 text-amber-400" />
            QUEUED
          </span>
        );
      case TEST_RUN_STATUS.RUNNING:
        return (
          <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-cyan-950/70 text-cyan-300 border border-cyan-800/70 animate-pulse">
            <Loader2 className="w-3 h-3 animate-spin text-cyan-400" />
            RUNNING
          </span>
        );
      case TEST_RUN_STATUS.SUCCEEDED:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-950/60 text-emerald-300 border border-emerald-800/60">
            <CheckCircle2 className="w-3 h-3 text-emerald-400" />
            SUCCEEDED
          </span>
        );
      case TEST_RUN_STATUS.FAILED:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-rose-950/60 text-rose-300 border border-rose-800/60">
            <XCircle className="w-3 h-3 text-rose-400" />
            FAILED
          </span>
        );
      case TEST_RUN_STATUS.CANCELLED:
        return (
          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-800 text-slate-400 border border-slate-700">
            <Ban className="w-3 h-3 text-slate-400" />
            CANCELLED
          </span>
        );
      default:
        return <span className="text-xs text-slate-400">{status}</span>;
    }
  };

  const hasActiveRuns = runs.some(
    (r) => r.status === TEST_RUN_STATUS.QUEUED || r.status === TEST_RUN_STATUS.RUNNING
  );

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-100 flex items-center gap-2">
            <PlaySquare className="w-5 h-5 text-emerald-400" />
            Test Runs
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Asynchronous orchestration lifecycle, BullMQ worker consumers, and progress metrics.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {hasActiveRuns && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyan-950/40 border border-cyan-800/50 text-[11px] font-medium text-cyan-300">
              <Radio className="w-3 h-3 animate-ping text-cyan-400" />
              <span>Live Polling (2.5s)</span>
            </div>
          )}

          <button
            onClick={() => loadData(false)}
            className="p-2 rounded-lg bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700 transition border border-slate-700 text-sm"
            title="Refresh Runs"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>

          {canMutate && (
            <button
              onClick={() => {
                if (projects.length > 0 && !selectedProjectId) {
                  setSelectedProjectId(projects[0].id);
                  if (projects[0].targetWhitelist[0]) {
                    setTargetUrlInput(`http://${projects[0].targetWhitelist[0]}`);
                  }
                }
                setIsTriggerModalOpen(true);
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-sm transition shadow-sm"
            >
              <Plus className="w-4 h-4" />
              <span>Trigger Test Run</span>
            </button>
          )}
        </div>
      </div>

      {error && <ErrorAlert message={error} onDismiss={() => setError(null)} />}

      {/* Runs Content */}
      {loading ? (
        <LoadingSpinner label="Loading test runs..." size="md" />
      ) : runs.length === 0 ? (
        <EmptyState
          icon={<PlaySquare className="w-8 h-8 text-emerald-400" />}
          title="No Test Runs Recorded"
          description="Enqueue your first asynchronous assurance test run to observe the BullMQ worker lifecycle."
          action={
            canMutate && projects.length > 0 ? (
              <button
                onClick={() => {
                  setSelectedProjectId(projects[0].id);
                  if (projects[0].targetWhitelist[0]) {
                    setTargetUrlInput(`http://${projects[0].targetWhitelist[0]}`);
                  }
                  setIsTriggerModalOpen(true);
                }}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-sm transition"
              >
                <Plus className="w-4 h-4" />
                <span>Trigger First Test Run</span>
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="bg-slate-900/80 border border-slate-800 rounded-xl overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950/60 border-b border-slate-800 text-slate-400 font-semibold uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="py-3 px-4">Run Identifier</th>
                  <th className="py-3 px-4">Target Endpoint</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 w-64">Lifecycle Progress</th>
                  <th className="py-3 px-4">Timestamps</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-slate-300">
                {runs.map((run) => {
                  const isActive =
                    run.status === TEST_RUN_STATUS.QUEUED ||
                    run.status === TEST_RUN_STATUS.RUNNING;

                  return (
                    <tr
                      key={run.id}
                      className="hover:bg-slate-800/30 transition-colors"
                    >
                      <td className="py-3.5 px-4 font-mono font-medium text-slate-200">
                        <div className="flex flex-col">
                          <span className="text-slate-100 font-mono">
                            {run.id.slice(-8)}
                          </span>
                          <span className="text-[10px] text-slate-500 font-sans mt-0.5">
                            {run.jobType}
                          </span>
                        </div>
                      </td>

                      <td className="py-3.5 px-4 max-w-xs">
                        <div className="flex items-center gap-1.5 truncate">
                          <ExternalLink className="w-3 h-3 text-slate-500 shrink-0" />
                          <span className="truncate text-slate-200 font-mono text-[11px]" title={run.targetUrl}>
                            {run.targetUrl}
                          </span>
                        </div>
                        {run.targetBranch && (
                          <span className="text-[10px] text-slate-400 mt-0.5 block">
                            branch: {run.targetBranch}
                          </span>
                        )}
                      </td>

                      <td className="py-3.5 px-4 whitespace-nowrap">
                        {getStatusBadge(run.status)}
                      </td>

                      <td className="py-3.5 px-4">
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-slate-400 truncate max-w-[180px]" title={run.currentStep}>
                              {run.currentStep || 'Processing...'}
                            </span>
                            <span className="font-mono font-medium text-slate-200">
                              {run.progress}%
                            </span>
                          </div>
                          <div className="w-full bg-slate-950 rounded-full h-1.5 overflow-hidden border border-slate-800">
                            <div
                              className={`h-full transition-all duration-500 rounded-full ${
                                run.status === TEST_RUN_STATUS.SUCCEEDED
                                  ? 'bg-emerald-500'
                                  : run.status === TEST_RUN_STATUS.FAILED
                                  ? 'bg-rose-500'
                                  : run.status === TEST_RUN_STATUS.CANCELLED
                                  ? 'bg-slate-600'
                                  : 'bg-cyan-500 animate-pulse'
                              }`}
                              style={{ width: `${run.progress}%` }}
                            />
                          </div>
                          {run.failureReason && (
                            <p className="text-[10px] text-rose-400 font-medium truncate" title={run.failureReason}>
                              {run.failureReason}
                            </p>
                          )}
                        </div>
                      </td>

                      <td className="py-3.5 px-4 text-[11px] text-slate-400 whitespace-nowrap">
                        <div>
                          Queued: {new Date(run.timestamps.queuedAt).toLocaleTimeString()}
                        </div>
                        {run.timestamps.completedAt && (
                          <div className="text-slate-500 mt-0.5">
                            Done: {new Date(run.timestamps.completedAt).toLocaleTimeString()}
                          </div>
                        )}
                      </td>

                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        {isActive && canMutate && (
                          <button
                            onClick={() => handleCancel(run.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-950/40 hover:bg-rose-900/50 text-rose-300 border border-rose-800/50 text-xs font-medium transition"
                          >
                            <Ban className="w-3 h-3" />
                            <span>Cancel</span>
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Modal: Trigger Test Run */}
      {isTriggerModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-xl max-w-lg w-full p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-100 flex items-center gap-2">
                <PlaySquare className="w-5 h-5 text-emerald-400" />
                Dispatch Asynchronous Test Run
              </h2>
              <button
                onClick={() => setIsTriggerModalOpen(false)}
                className="text-slate-400 hover:text-slate-200 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {triggerError && (
              <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-800/60 text-xs text-rose-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{triggerError}</span>
              </div>
            )}

            <form onSubmit={handleTriggerSubmit} className="space-y-4">
              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Project *
                </label>
                <select
                  required
                  value={selectedProjectId}
                  onChange={(e) => {
                    const id = e.target.value;
                    setSelectedProjectId(id);
                    const p = projects.find((proj) => proj.id === id);
                    if (p && p.targetWhitelist[0]) {
                      setTargetUrlInput(`http://${p.targetWhitelist[0]}`);
                    }
                  }}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500"
                >
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.defaultBranch})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Target Endpoint URL *
                </label>
                <input
                  type="url"
                  required
                  placeholder="https://api.staging.internal"
                  value={targetUrlInput}
                  onChange={(e) => setTargetUrlInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500"
                />
                {selectedProject && (
                  <div className="mt-1.5 text-[11px] text-slate-400">
                    <span>Authorized whitelist targets: </span>
                    <span className="font-mono text-emerald-400">
                      {selectedProject.targetWhitelist.join(', ')}
                    </span>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-slate-300 font-medium mb-1">
                    Branch (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder={selectedProject?.defaultBranch || 'main'}
                    value={branchInput}
                    onChange={(e) => setBranchInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 font-medium mb-1">
                    Commit SHA (Optional)
                  </label>
                  <input
                    type="text"
                    placeholder="e.g. 7b0a8f9"
                    value={commitShaInput}
                    onChange={(e) => setCommitShaInput(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsTriggerModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={triggerSubmitting}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium transition disabled:opacity-50"
                >
                  {triggerSubmitting ? 'Enqueuing...' : 'Enqueue Run'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
