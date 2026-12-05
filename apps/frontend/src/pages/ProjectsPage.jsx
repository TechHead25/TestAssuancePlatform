/**
 * [PARTH] Create projects and register authorized target URLs. Backend SSRF
 * rejections (private / loopback / metadata addresses) are shown inline.
 */
import { useCallback, useEffect, useState } from 'react';
import { FolderPlus, Globe, Lock, Play, Plus, Trash2 } from 'lucide-react';
import { validateAddTarget, validateCreateProject } from '@assurance/shared';
import { api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import TriggerRunModal from '../components/TriggerRunModal.jsx';
import { Button, Card, EmptyState, ErrorAlert, Field, Spinner, inputClass, timeAgo } from '../components/ui.jsx';

function CreateProjectForm({ onCreated }) {
  const [form, setForm] = useState({ name: '', description: '', target: '' });
  const [errors, setErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    const payload = { name: form.name, description: form.description, targets: form.target.trim() ? [form.target.trim()] : [] };
    const v = validateCreateProject(payload);
    setErrors(v.errors);
    if (!v.valid) return;
    setBusy(true);
    setError(null);
    try {
      const { project } = await api.createProject(payload);
      setForm({ name: '', description: '', target: '' });
      onCreated(project);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card className="p-5">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-slate-700">
        <FolderPlus className="h-4 w-4" /> New project
      </h2>
      <form onSubmit={submit} className="mt-4 space-y-3" noValidate>
        <Field label="Name" error={errors.name}>
          <input className={inputClass} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Customer portal" />
        </Field>
        <Field label="Description">
          <textarea className={inputClass} rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
        </Field>
        <Field label="First target URL (optional)" error={errors['targets.0']} hint="Only http(s) URLs resolving to public IPs are accepted.">
          <input className={inputClass} value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })} placeholder="https://staging.example.com" />
        </Field>
        <ErrorAlert error={error} />
        <Button type="submit" loading={busy} className="w-full">
          Create project
        </Button>
      </form>
    </Card>
  );
}

function AddTargetForm({ project, onUpdated }) {
  const [url, setUrl] = useState('');
  const [label, setLabel] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    const v = validateAddTarget({ url, label });
    if (!v.valid) return setError({ message: v.errors.url ?? 'Invalid target' });
    setBusy(true);
    setError(null);
    try {
      const res = await api.addTarget(project.id, { url, label });
      setUrl('');
      setLabel('');
      onUpdated(res.project);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="mt-3 space-y-2" noValidate>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input className={`${inputClass} flex-[2]`} placeholder="https://target.example.com" value={url} onChange={(e) => setUrl(e.target.value)} aria-label="Target URL" />
        <input className={`${inputClass} flex-1`} placeholder="Label (optional)" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Target label" />
        <Button type="submit" variant="secondary" loading={busy}>
          <Plus className="h-4 w-4" /> Authorize
        </Button>
      </div>
      <ErrorAlert error={error} />
    </form>
  );
}

export default function ProjectsPage() {
  const { isAdmin, canRun } = useAuth();
  const [projects, setProjects] = useState(null);
  const [error, setError] = useState(null);
  const [runFor, setRunFor] = useState(null);

  const load = useCallback(async () => {
    try {
      setProjects((await api.listProjects()).projects);
    } catch (err) {
      setError(err);
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const replace = (p) => setProjects((ps) => ps.map((x) => (x.id === p.id ? p : x)));

  async function removeTarget(project, target) {
    if (!window.confirm(`Remove target ${target.url}?`)) return;
    try {
      replace((await api.removeTarget(project.id, target.id)).project);
    } catch (err) {
      setError(err);
    }
  }
  async function removeProject(project) {
    if (!window.confirm(`Delete project "${project.name}" and its run history? This cannot be undone.`)) return;
    try {
      await api.deleteProject(project.id);
      setProjects((ps) => ps.filter((x) => x.id !== project.id));
    } catch (err) {
      setError(err);
    }
  }

  if (!projects && !error) return <Spinner />;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Projects &amp; Targets</h1>
        <p className="text-sm text-slate-500">Register the applications you are authorized to test.</p>
      </div>
      <ErrorAlert error={error} />
      {!isAdmin && (
        <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-3 text-sm text-slate-600">
          <Lock className="h-4 w-4 text-slate-400" /> You have the TESTER role: you can trigger and cancel runs. Only admins can manage projects and targets.
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        {isAdmin && (
          <div className="lg:col-span-1">
            <CreateProjectForm onCreated={(p) => setProjects((ps) => [p, ...ps])} />
          </div>
        )}
        <div className={`space-y-4 ${isAdmin ? 'lg:col-span-2' : 'lg:col-span-3'}`}>
          {projects?.length === 0 && (
            <Card>
              <EmptyState icon={FolderPlus} title="No projects yet">
                {isAdmin ? 'Create your first project on the left.' : 'Ask an admin to create a project.'}
              </EmptyState>
            </Card>
          )}
          {projects?.map((p) => (
            <Card key={p.id} className="p-5" data-testid="project-card">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-slate-800">{p.name}</h3>
                  {p.description && <p className="mt-0.5 text-sm text-slate-500">{p.description}</p>}
                  <p className="mt-1 text-xs text-slate-400">Created {timeAgo(p.createdAt)}</p>
                </div>
                {isAdmin && (
                  <Button variant="ghost" size="sm" onClick={() => removeProject(p)} aria-label={`Delete ${p.name}`}>
                    <Trash2 className="h-4 w-4" />
                  </Button>
                )}
              </div>

              <div className="mt-4">
                <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">Authorized targets ({p.targets.length})</div>
                <ul className="mt-2 divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {p.targets.length === 0 && <li className="px-3 py-3 text-sm text-slate-400">No targets registered.</li>}
                  {p.targets.map((t) => (
                    <li key={t.id} className="flex items-center justify-between gap-2 px-3 py-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <Globe className="h-4 w-4 shrink-0 text-slate-400" />
                        <div className="min-w-0">
                          <div className="truncate font-mono text-sm text-slate-700">{t.url}</div>
                          {t.label && <div className="truncate text-xs text-slate-500">{t.label}</div>}
                        </div>
                      </div>
                      <div className="flex shrink-0 gap-1">
                        {canRun && (
                          <Button size="sm" variant="secondary" onClick={() => setRunFor({ projectId: p.id, targetId: t.id })}>
                            <Play className="h-3.5 w-3.5" /> Run
                          </Button>
                        )}
                        {isAdmin && (
                          <Button size="sm" variant="ghost" onClick={() => removeTarget(p, t)} aria-label={`Remove ${t.url}`}>
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
                {isAdmin && <AddTargetForm project={p} onUpdated={replace} />}
              </div>
            </Card>
          ))}
        </div>
      </div>

      <TriggerRunModal
        open={Boolean(runFor)}
        onClose={() => setRunFor(null)}
        projects={projects?.filter((p) => p.targets.length) ?? []}
        initialProjectId={runFor?.projectId}
        initialTargetId={runFor?.targetId}
      />
    </div>
  );
}
