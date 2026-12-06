/**
 * [PARTH] Trigger-run wizard: pick project → target → adapter → configuration.
 * A client-side UUID idempotencyKey is generated per submission so accidental
 * double-clicks / retries never spawn duplicate jobs.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Globe, ScanSearch, X } from 'lucide-react';
import { ADAPTER_LABELS, AdapterType } from '@assurance/shared';
import { api, uuid } from '../api/client.js';
import { Button, ErrorAlert, Field, inputClass } from './ui.jsx';

const ADAPTER_INFO = {
  [AdapterType.PLAYWRIGHT]: {
    icon: Globe,
    blurb: 'Headless Chromium on a live website: HTTP/JS errors, broken links, security headers, cookies, TLS and WCAG accessibility (axe-core).',
  },
  [AdapterType.TRIVY]: {
    icon: ScanSearch,
    blurb: 'Scans a git repository: vulnerable dependencies (Trivy), insecure code (Semgrep) or secrets in git history (Gitleaks). Trivy also scans container images.',
  },
};

export default function TriggerRunModal({ open, onClose, projects, initialProjectId, initialTargetId }) {
  const navigate = useNavigate();
  const [projectId, setProjectId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [adapterType, setAdapterType] = useState(AdapterType.PLAYWRIGHT);
  const [pw, setPw] = useState({
    checkLinks: true,
    maxLinks: 25,
    waitUntil: 'load',
    checkSecurityHeaders: true,
    checkAccessibility: true,
    checkCookies: true,
    checkTls: true,
  });
  const [tv, setTv] = useState({ scanner: 'trivy', scanType: 'repo', image: '', gitDepth: 500 });
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState(null);
  const idempotencyKey = useRef(null);

  useEffect(() => {
    if (!open) return;
    const pid = initialProjectId ?? projects[0]?.id ?? '';
    setProjectId(pid);
    setTargetId(initialTargetId ?? projects.find((p) => p.id === pid)?.targets[0]?.id ?? '');
    setError(null);
    idempotencyKey.current = uuid(); // one key per submission attempt
    // Only reset when the modal opens — `projects` is often a fresh array each render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialProjectId, initialTargetId]);

  const project = useMemo(() => projects.find((p) => p.id === projectId), [projects, projectId]);
  if (!open) return null;

  const config =
    adapterType === AdapterType.PLAYWRIGHT
      ? { ...pw, maxLinks: Number(pw.maxLinks) || 0 }
      : tv.scanner === 'semgrep'
        ? { scanner: 'semgrep' }
        : tv.scanner === 'gitleaks'
          ? { scanner: 'gitleaks', gitDepth: Number(tv.gitDepth) || 500 }
          : { scanner: 'trivy', scanType: tv.scanType, ...(tv.scanType === 'image' ? { image: tv.image.trim() } : {}) };

  async function submit(e) {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const { run } = await api.createRun({ projectId, targetId, adapterType, config, idempotencyKey: idempotencyKey.current });
      idempotencyKey.current = uuid();
      onClose();
      navigate(`/runs/${run.id}`);
    } catch (err) {
      setError(err);
      // Network failure: keep the same key so a retry is deduplicated server-side.
      if (err.status && err.status < 500) idempotencyKey.current = uuid();
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="trigger-title">
      <div className="absolute inset-0 bg-slate-900/50" onClick={onClose} />
      <form onSubmit={submit} className="relative max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <h2 id="trigger-title" className="text-lg font-semibold">Trigger test run</h2>
          <button type="button" onClick={onClose} className="rounded p-1 text-slate-500 hover:bg-slate-100" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-5 px-6 py-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Project">
              <select
                className={inputClass}
                value={projectId}
                onChange={(e) => {
                  setProjectId(e.target.value);
                  setTargetId(projects.find((p) => p.id === e.target.value)?.targets[0]?.id ?? '');
                }}
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Authorized target" error={project && !project.targets.length ? 'This project has no targets yet' : null}>
              <select className={inputClass} value={targetId} onChange={(e) => setTargetId(e.target.value)} disabled={!project?.targets.length}>
                {project?.targets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label ? `${t.label} — ` : ''}
                    {t.url}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <div>
            <span className="mb-2 block text-sm font-medium text-slate-700">Testing engine</span>
            <div className="grid gap-3 sm:grid-cols-2">
              {Object.values(AdapterType).map((type) => {
                const { icon: Icon, blurb } = ADAPTER_INFO[type];
                const active = adapterType === type;
                return (
                  <button
                    type="button"
                    key={type}
                    onClick={() => setAdapterType(type)}
                    className={`rounded-xl border p-3 text-left transition ${active ? 'border-indigo-500 bg-indigo-50 ring-1 ring-indigo-500' : 'border-slate-200 hover:border-slate-300'}`}
                  >
                    <div className="flex items-center gap-2 text-sm font-semibold">
                      <Icon className={`h-4 w-4 ${active ? 'text-indigo-600' : 'text-slate-500'}`} /> {type}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">{ADAPTER_LABELS[type]}</div>
                    <p className="mt-1.5 text-xs text-slate-600">{blurb}</p>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 p-4">
            <div className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-500">Configuration</div>
            {adapterType === AdapterType.PLAYWRIGHT ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Wait until">
                  <select className={inputClass} value={pw.waitUntil} onChange={(e) => setPw({ ...pw, waitUntil: e.target.value })}>
                    <option value="load">load</option>
                    <option value="domcontentloaded">domcontentloaded</option>
                    <option value="networkidle">networkidle</option>
                  </select>
                </Field>
                <Field label="Max links to check">
                  <input type="number" min="0" max="200" className={inputClass} value={pw.maxLinks} onChange={(e) => setPw({ ...pw, maxLinks: e.target.value })} />
                </Field>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={pw.checkLinks} onChange={(e) => setPw({ ...pw, checkLinks: e.target.checked })} /> Check broken links
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={pw.checkSecurityHeaders} onChange={(e) => setPw({ ...pw, checkSecurityHeaders: e.target.checked })} /> Check security headers
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={pw.checkAccessibility} onChange={(e) => setPw({ ...pw, checkAccessibility: e.target.checked })} /> Accessibility (axe-core WCAG)
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={pw.checkCookies} onChange={(e) => setPw({ ...pw, checkCookies: e.target.checked })} /> Cookie security flags
                </label>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={pw.checkTls} onChange={(e) => setPw({ ...pw, checkTls: e.target.checked })} /> TLS certificate &amp; protocol
                </label>
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Scanner">
                  <select className={inputClass} value={tv.scanner} onChange={(e) => setTv({ ...tv, scanner: e.target.value })}>
                    <option value="trivy">Trivy (dependencies, misconfig, secrets)</option>
                    <option value="semgrep">Semgrep (SAST: insecure code)</option>
                    <option value="gitleaks">Gitleaks (secrets in git history)</option>
                  </select>
                </Field>
                {tv.scanner !== 'trivy' && <p className="self-end pb-2 text-xs text-slate-500">Target URL must be a git repository</p>}
                {tv.scanner === 'gitleaks' && (
                  <Field label="Commits of history to scan">
                    <input type="number" min="1" max="5000" className={inputClass} value={tv.gitDepth} onChange={(e) => setTv({ ...tv, gitDepth: e.target.value })} />
                  </Field>
                )}
                {tv.scanner === 'trivy' && (
                  <Field label="Scan type" hint={tv.scanType === 'repo' ? 'Target URL must be a git repository' : undefined}>
                    <select className={inputClass} value={tv.scanType} onChange={(e) => setTv({ ...tv, scanType: e.target.value })}>
                      <option value="repo">Git repository</option>
                      <option value="image">Container image</option>
                    </select>
                  </Field>
                )}
                {tv.scanner === 'trivy' && tv.scanType === 'image' && (
                  <div className="sm:col-span-2">
                    <Field label="Image reference">
                      <input className={inputClass} placeholder="nginx:1.25" value={tv.image} onChange={(e) => setTv({ ...tv, image: e.target.value })} required />
                    </Field>
                  </div>
                )}
              </div>
            )}
          </div>

          <ErrorAlert error={error} />
          <p className="font-mono text-[11px] text-slate-400">idempotencyKey: {idempotencyKey.current}</p>
        </div>

        <div className="flex justify-end gap-2 border-t border-slate-200 px-6 py-4">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={submitting} disabled={!targetId}>
            Start run
          </Button>
        </div>
      </form>
    </div>
  );
}
