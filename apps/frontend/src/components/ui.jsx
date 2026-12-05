/** [PARTH] Small shared UI primitives. */
import { Loader2 } from 'lucide-react';
import { Severity } from '@assurance/shared';

export function Button({ variant = 'primary', size = 'md', loading = false, className = '', children, ...props }) {
  const base = 'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50';
  const sizes = { sm: 'px-2.5 py-1.5 text-xs', md: 'px-3.5 py-2 text-sm' };
  const variants = {
    primary: 'bg-indigo-600 text-white hover:bg-indigo-700 shadow-sm',
    secondary: 'bg-white text-slate-700 border border-slate-300 hover:bg-slate-50',
    danger: 'bg-red-600 text-white hover:bg-red-700 shadow-sm',
    ghost: 'text-slate-600 hover:bg-slate-100',
  };
  return (
    <button className={`${base} ${sizes[size]} ${variants[variant]} ${className}`} disabled={loading || props.disabled} {...props}>
      {loading && <Loader2 className="h-4 w-4 animate-spin" />}
      {children}
    </button>
  );
}

export function Card({ className = '', children, ...props }) {
  return (
    <div className={`rounded-xl border border-slate-200 bg-white shadow-sm ${className}`} {...props}>
      {children}
    </div>
  );
}

export function Field({ label, error, hint, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-slate-700">{label}</span>
      {children}
      {hint && !error && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
      {error && <span className="mt-1 block text-xs font-medium text-red-600">{error}</span>}
    </label>
  );
}

export const inputClass =
  'block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm shadow-sm placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none focus:ring-1 focus:ring-indigo-500';

export function ErrorAlert({ error, className = '' }) {
  if (!error) return null;
  const details = error.details && typeof error.details === 'object' ? Object.entries(error.details) : [];
  return (
    <div role="alert" className={`rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800 ${className}`}>
      <div className="font-medium">
        {error.code && error.code !== 'HTTP_ERROR' && <span className="mr-2 rounded bg-red-100 px-1.5 py-0.5 font-mono text-xs">{error.code}</span>}
        {error.message ?? String(error)}
      </div>
      {details.length > 0 && error.code === 'VALIDATION_ERROR' && (
        <ul className="mt-1 list-disc pl-5 text-xs">
          {details.map(([k, v]) => (
            <li key={k}>
              <span className="font-mono">{k}</span>: {String(v)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function Spinner({ label = 'Loading…' }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
      <Loader2 className="h-5 w-5 animate-spin" /> {label}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, children }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      {Icon && <Icon className="mb-3 h-10 w-10 text-slate-300" />}
      <p className="font-medium text-slate-700">{title}</p>
      {children && <div className="mt-1 text-sm text-slate-500">{children}</div>}
    </div>
  );
}

export const SEVERITY_STYLES = {
  [Severity.CRITICAL]: { badge: 'bg-red-100 text-red-800 ring-red-600/20', dot: 'bg-red-600', bar: 'bg-red-600' },
  [Severity.HIGH]: { badge: 'bg-orange-100 text-orange-800 ring-orange-600/20', dot: 'bg-orange-500', bar: 'bg-orange-500' },
  [Severity.MEDIUM]: { badge: 'bg-amber-100 text-amber-800 ring-amber-600/20', dot: 'bg-amber-500', bar: 'bg-amber-400' },
  [Severity.LOW]: { badge: 'bg-blue-100 text-blue-800 ring-blue-600/20', dot: 'bg-blue-500', bar: 'bg-blue-500' },
  [Severity.INFO]: { badge: 'bg-slate-100 text-slate-700 ring-slate-500/20', dot: 'bg-slate-400', bar: 'bg-slate-400' },
};

export function SeverityBadge({ severity }) {
  const s = SEVERITY_STYLES[severity] ?? SEVERITY_STYLES.INFO;
  return <span className={`inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold ring-1 ring-inset ${s.badge}`}>{severity}</span>;
}

export function timeAgo(iso) {
  if (!iso) return '—';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 5) return 'just now';
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(iso).toLocaleDateString();
}

export function duration(startIso, endIso) {
  if (!startIso) return '—';
  const ms = (endIso ? new Date(endIso) : new Date()) - new Date(startIso);
  if (ms < 1000) return `${ms} ms`;
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${s % 60}s`;
}
