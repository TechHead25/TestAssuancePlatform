import React, { useState, useEffect } from 'react';
import {
  FolderGit2,
  Plus,
  GitBranch,
  ShieldCheck,
  Archive,
  ExternalLink,
  Play,
  RefreshCw,
  X,
  AlertCircle,
} from 'lucide-react';
import { ProjectDto, CreateProjectInput } from '@assurance/shared';
import { fetchProjects, createProject, archiveProject } from '../api/projects.api.js';
import { triggerTestRun } from '../api/runs.api.js';
import { LoadingSpinner } from '../components/common/LoadingSpinner.js';
import { ErrorAlert } from '../components/common/ErrorAlert.js';
import { EmptyState } from '../components/common/EmptyState.js';
import { useAuth } from '../context/AuthContext.js';

export const ProjectsPage: React.FC = () => {
  const { user } = useAuth();
  const [projects, setProjects] = useState<ProjectDto[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Create Project Modal state
  const [isCreateModalOpen, setIsCreateModalOpen] = useState<boolean>(false);
  const [createSubmitting, setCreateSubmitting] = useState<boolean>(false);
  const [createError, setCreateError] = useState<string | null>(null);
  const [newProjectForm, setNewProjectForm] = useState<CreateProjectInput>({
    name: '',
    description: '',
    repositoryUrl: '',
    defaultBranch: 'main',
    targetWhitelist: [],
  });
  const [whitelistInput, setWhitelistInput] = useState<string>('');

  // Trigger Run Modal state
  const [activeProjectForRun, setActiveProjectForRun] = useState<ProjectDto | null>(null);
  const [runSubmitting, setRunSubmitting] = useState<boolean>(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [runTargetUrl, setRunTargetUrl] = useState<string>('');
  const [runSuccessMsg, setRunSuccessMsg] = useState<string | null>(null);

  const canMutate = user?.role === 'ADMIN' || user?.role === 'ENGINEER';

  const loadProjects = async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await fetchProjects(false);
      setProjects(data);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to retrieve projects';
      setError(msg);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProjects();
  }, []);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);

    const whitelist = whitelistInput
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    if (whitelist.length === 0) {
      setCreateError('At least one authorized target whitelist hostname is required (e.g. localhost, api.staging.com).');
      return;
    }

    try {
      setCreateSubmitting(true);
      await createProject({
        ...newProjectForm,
        targetWhitelist: whitelist,
      });

      setIsCreateModalOpen(false);
      setNewProjectForm({
        name: '',
        description: '',
        repositoryUrl: '',
        defaultBranch: 'main',
        targetWhitelist: [],
      });
      setWhitelistInput('');
      await loadProjects();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to create project';
      setCreateError(msg);
    } finally {
      setCreateSubmitting(false);
    }
  };

  const handleArchive = async (id: string, name: string) => {
    if (!window.confirm(`Are you sure you want to archive project "${name}"? Active runs will be halted.`)) {
      return;
    }

    try {
      await archiveProject(id);
      await loadProjects();
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to archive project';
      setError(msg);
    }
  };

  const handleTriggerRunSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProjectForRun) return;

    setRunError(null);
    setRunSuccessMsg(null);

    try {
      setRunSubmitting(true);
      await triggerTestRun(activeProjectForRun.id, {
        targetUrl: runTargetUrl,
        targetBranch: activeProjectForRun.defaultBranch,
      });

      setRunSuccessMsg(`Asynchronous test run enqueued successfully!`);
      setTimeout(() => {
        setActiveProjectForRun(null);
        setRunSuccessMsg(null);
        setRunTargetUrl('');
      }, 1500);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Failed to trigger test run';
      setRunError(msg);
    } finally {
      setRunSubmitting(false);
    }
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold text-slate-100 flex items-center gap-2">
            <FolderGit2 className="w-5 h-5 text-emerald-400" />
            Projects
          </h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Manage repositories, target environments, and scan policy whitelists.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={loadProjects}
            className="p-2 rounded-lg bg-slate-800 text-slate-300 hover:text-white hover:bg-slate-700 transition border border-slate-700 text-sm"
            title="Refresh Projects"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>

          {canMutate && (
            <button
              onClick={() => setIsCreateModalOpen(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-sm transition shadow-sm"
            >
              <Plus className="w-4 h-4" />
              <span>New Project</span>
            </button>
          )}
        </div>
      </div>

      {error && <ErrorAlert message={error} onDismiss={() => setError(null)} />}

      {/* Content */}
      {loading ? (
        <LoadingSpinner label="Loading projects..." size="md" />
      ) : projects.length === 0 ? (
        <EmptyState
          icon={<FolderGit2 className="w-8 h-8 text-emerald-400" />}
          title="No Projects Configured"
          description="Register your first repository and configure authorized target whitelists to start assurance testing."
          action={
            canMutate ? (
              <button
                onClick={() => setIsCreateModalOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium text-sm transition"
              >
                <Plus className="w-4 h-4" />
                <span>Create First Project</span>
              </button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
          {projects.map((project) => (
            <div
              key={project.id}
              className="p-5 rounded-xl bg-slate-900/80 border border-slate-800 hover:border-slate-700/80 transition flex flex-col justify-between space-y-4 shadow-sm"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-semibold text-slate-100 text-base leading-snug">
                    {project.name}
                  </h3>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-mono font-medium bg-slate-800 text-slate-300 border border-slate-700/60">
                    <GitBranch className="w-3 h-3 text-emerald-400" />
                    {project.defaultBranch}
                  </span>
                </div>

                {project.description && (
                  <p className="text-xs text-slate-400 mt-1.5 line-clamp-2">
                    {project.description}
                  </p>
                )}

                <div className="mt-3">
                  <a
                    href={project.repositoryUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-emerald-400 transition break-all"
                  >
                    <ExternalLink className="w-3 h-3 shrink-0" />
                    <span className="truncate">{project.repositoryUrl}</span>
                  </a>
                </div>

                {/* Target Whitelist */}
                <div className="mt-4 pt-3 border-t border-slate-800/80">
                  <div className="flex items-center gap-1.5 text-xs text-slate-400 mb-2 font-medium">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Authorized Target Whitelist</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {project.targetWhitelist.map((target, idx) => (
                      <span
                        key={idx}
                        className="px-2 py-0.5 rounded text-[11px] font-mono bg-emerald-950/40 text-emerald-300 border border-emerald-800/50"
                      >
                        {target}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              {/* Actions Footer */}
              <div className="pt-3 border-t border-slate-800 flex items-center justify-between gap-2">
                {canMutate && (
                  <button
                    onClick={() => {
                      setActiveProjectForRun(project);
                      setRunTargetUrl(
                        project.targetWhitelist[0]
                          ? `http://${project.targetWhitelist[0]}`
                          : ''
                      );
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 text-emerald-300 border border-emerald-500/30 text-xs font-medium transition"
                  >
                    <Play className="w-3.5 h-3.5 fill-current" />
                    <span>Run Scan</span>
                  </button>
                )}

                {user?.role === 'ADMIN' && (
                  <button
                    onClick={() => handleArchive(project.id, project.name)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-950/20 text-xs transition"
                    title="Archive Project"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>Archive</span>
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Modal: Create Project */}
      {isCreateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-xl max-w-lg w-full p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-slate-100 flex items-center gap-2">
                <Plus className="w-5 h-5 text-emerald-400" />
                Register New Project
              </h2>
              <button
                onClick={() => setIsCreateModalOpen(false)}
                className="text-slate-400 hover:text-slate-200 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {createError && (
              <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-800/60 text-xs text-rose-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{createError}</span>
              </div>
            )}

            <form onSubmit={handleCreateSubmit} className="space-y-4 text-xs">
              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Project Name *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. Core Web Platform"
                  value={newProjectForm.name}
                  onChange={(e) =>
                    setNewProjectForm({ ...newProjectForm, name: e.target.value })
                  }
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Description
                </label>
                <input
                  type="text"
                  placeholder="Brief summary of repository purpose"
                  value={newProjectForm.description}
                  onChange={(e) =>
                    setNewProjectForm({
                      ...newProjectForm,
                      description: e.target.value,
                    })
                  }
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-slate-300 font-medium mb-1">
                    Repository URL *
                  </label>
                  <input
                    type="url"
                    required
                    placeholder="https://github.com/my-org/repo"
                    value={newProjectForm.repositoryUrl}
                    onChange={(e) =>
                      setNewProjectForm({
                        ...newProjectForm,
                        repositoryUrl: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-slate-300 font-medium mb-1">
                    Branch *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="main"
                    value={newProjectForm.defaultBranch}
                    onChange={(e) =>
                      setNewProjectForm({
                        ...newProjectForm,
                        defaultBranch: e.target.value,
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Target Whitelist (Comma-Separated) *
                </label>
                <input
                  type="text"
                  required
                  placeholder="e.g. localhost:3000, api.staging.internal, example.com"
                  value={whitelistInput}
                  onChange={(e) => setWhitelistInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500"
                />
                <p className="text-[11px] text-slate-400 mt-1">
                  Enforces strict SSRF policy. Scans will only execute against hostnames or IPs explicitly registered in this whitelist.
                </p>
              </div>

              <div className="pt-3 border-t border-slate-800 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsCreateModalOpen(false)}
                  className="px-3.5 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition text-xs font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={createSubmitting}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium transition text-xs disabled:opacity-50"
                >
                  {createSubmitting ? 'Registering...' : 'Register Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Trigger Run Shortcut */}
      {activeProjectForRun && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
          <div className="bg-slate-900 border border-slate-800 rounded-xl max-w-md w-full p-6 shadow-2xl space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-100 flex items-center gap-2">
                <Play className="w-4 h-4 text-emerald-400" />
                Trigger Orchestration Test Run
              </h2>
              <button
                onClick={() => setActiveProjectForRun(null)}
                className="text-slate-400 hover:text-slate-200 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-slate-400 text-xs">
              Project: <strong className="text-slate-200">{activeProjectForRun.name}</strong>
            </p>

            {runError && (
              <div className="p-3 rounded-lg bg-rose-950/40 border border-rose-800/60 text-xs text-rose-300 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                <span>{runError}</span>
              </div>
            )}

            {runSuccessMsg && (
              <div className="p-3 rounded-lg bg-emerald-950/40 border border-emerald-800/60 text-xs text-emerald-300">
                {runSuccessMsg}
              </div>
            )}

            <form onSubmit={handleTriggerRunSubmit} className="space-y-4">
              <div>
                <label className="block text-slate-300 font-medium mb-1">
                  Target Endpoint URL *
                </label>
                <input
                  type="url"
                  required
                  placeholder="https://api.staging.internal/v1"
                  value={runTargetUrl}
                  onChange={(e) => setRunTargetUrl(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-slate-200 focus:outline-none focus:border-emerald-500"
                />
                <div className="mt-2 text-[11px] text-slate-400">
                  <span>Allowed project targets: </span>
                  <span className="font-mono text-emerald-400">
                    {activeProjectForRun.targetWhitelist.join(', ')}
                  </span>
                </div>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setActiveProjectForRun(null)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={runSubmitting}
                  className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-medium transition disabled:opacity-50"
                >
                  {runSubmitting ? 'Dispatching...' : 'Dispatch Test Run'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
