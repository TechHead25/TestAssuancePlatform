/** [PARTH] Sidebar navigation, header and user role indicator. */
import { useEffect, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { BookOpen, FolderKanban, LayoutDashboard, ListChecks, LogOut, Menu, ShieldCheck, X } from 'lucide-react';
import { API_DOCS_URL, USE_MOCK, api } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';

const NAV = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/projects', label: 'Projects & Targets', icon: FolderKanban },
  { to: '/runs', label: 'Test Runs', icon: ListChecks },
];

function HealthDot() {
  const [health, setHealth] = useState(null);
  useEffect(() => {
    let alive = true;
    const check = () =>
      api
        .health()
        .then((h) => alive && setHealth(h))
        .catch(() => alive && setHealth({ status: 'down' }));
    check();
    const t = setInterval(check, 15000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);
  const ok = health?.status === 'ok';
  const label = USE_MOCK ? 'Mock mode (offline)' : !health ? 'Checking…' : ok ? 'All systems operational' : `Degraded · mongo ${health.mongo ?? '?'} · redis ${health.redis ?? '?'}`;
  return (
    <div className="flex items-center gap-2 text-xs text-slate-400" title={label}>
      <span className={`h-2 w-2 rounded-full ${USE_MOCK ? 'bg-amber-400' : !health ? 'bg-slate-500' : ok ? 'bg-emerald-400' : 'bg-red-500'}`} />
      <span className="truncate">{label}</span>
    </div>
  );
}

export default function Layout() {
  const { user, logout } = useAuth();
  const [open, setOpen] = useState(false);

  const sidebar = (
    <div className="flex h-full flex-col bg-slate-900 text-slate-200">
      <div className="flex items-center gap-2.5 px-5 py-5">
        <div className="rounded-lg bg-indigo-500/20 p-1.5">
          <ShieldCheck className="h-6 w-6 text-indigo-400" />
        </div>
        <div>
          <div className="text-sm font-semibold text-white">Assurance</div>
          <div className="text-xs text-slate-400">Orchestrator</div>
        </div>
      </div>
      <nav className="flex-1 space-y-1 px-3">
        {NAV.map(({ to, label, icon: Icon, end }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            onClick={() => setOpen(false)}
            className={({ isActive }) =>
              `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition ${isActive ? 'bg-slate-800 text-white' : 'text-slate-400 hover:bg-slate-800/60 hover:text-white'}`
            }
          >
            <Icon className="h-4 w-4" /> {label}
          </NavLink>
        ))}
        {!USE_MOCK && (
          <a href={API_DOCS_URL} target="_blank" rel="noreferrer" className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium text-slate-400 hover:bg-slate-800/60 hover:text-white">
            <BookOpen className="h-4 w-4" /> API Docs
          </a>
        )}
      </nav>
      <div className="border-t border-slate-800 px-4 py-4">
        <HealthDot />
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen">
      <aside className="fixed inset-y-0 left-0 hidden w-60 lg:block">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/50" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-60">{sidebar}</aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-60">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-slate-200 bg-white/90 px-4 backdrop-blur sm:px-6">
          <button className="rounded p-1 text-slate-600 lg:hidden" onClick={() => setOpen(!open)} aria-label="Toggle navigation">
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
          <div className="hidden text-sm text-slate-500 lg:block">Application Assurance &amp; Security Testing</div>
          <div className="flex items-center gap-3">
            {USE_MOCK && <span className="rounded-md bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">MOCK DATA</span>}
            <div className="text-right">
              <div className="text-sm font-medium text-slate-800">{user?.name}</div>
              <div className="text-xs text-slate-500">{user?.email}</div>
            </div>
            <span
              data-testid="role-indicator"
              className={`rounded-md px-2 py-1 text-xs font-bold tracking-wide ${user?.role === 'ADMIN' ? 'bg-indigo-100 text-indigo-700' : 'bg-teal-100 text-teal-700'}`}
            >
              {user?.role}
            </span>
            <button onClick={logout} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 hover:text-slate-800" title="Sign out" aria-label="Sign out">
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
