/** [PARTH] Authentication form (login + register). */
import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ShieldCheck } from 'lucide-react';
import { validateLogin, validateRegister } from '@assurance/shared';
import { USE_MOCK } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { Button, ErrorAlert, Field, inputClass } from '../components/ui.jsx';

const DEMO = [
  { label: 'Admin', email: 'admin@assurance.test', password: 'Admin@12345' },
  { label: 'Tester', email: 'tester@assurance.test', password: 'Tester@12345' },
];

export default function LoginPage() {
  const { user, login, register } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ name: '', email: '', password: '' });
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={location.state?.from ?? '/'} replace />;

  async function submit(e) {
    e.preventDefault();
    const { valid, errors } = mode === 'login' ? validateLogin(form) : validateRegister(form);
    setFieldErrors(errors);
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      if (mode === 'login') await login(form.email, form.password);
      else await register(form);
      navigate(location.state?.from ?? '/', { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  }

  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  return (
    <div className="flex min-h-screen">
      <div className="hidden w-1/2 flex-col justify-between bg-slate-900 p-12 text-slate-200 lg:flex">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="h-8 w-8 text-indigo-400" />
          <span className="text-lg font-semibold text-white">Assurance Orchestrator</span>
        </div>
        <div>
          <h1 className="text-4xl font-bold leading-tight text-white">End-to-end application assurance &amp; security testing.</h1>
          <p className="mt-4 max-w-md text-slate-400">
            Register authorized targets, launch Playwright functional checks and Trivy/Semgrep security scans, and track every run live —
            with SSRF-safe execution, fenced workers and normalized findings.
          </p>
        </div>
        <div className="text-xs text-slate-500">Mini Project · Parth · Shrish · Alok · Ayushman</div>
      </div>

      <div className="flex flex-1 items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <ShieldCheck className="h-9 w-9 text-indigo-600" />
          </div>
          <h2 className="text-2xl font-bold">{mode === 'login' ? 'Sign in' : 'Create an account'}</h2>
          <p className="mt-1 text-sm text-slate-500">
            {mode === 'login' ? 'Welcome back.' : 'New accounts get the TESTER role (the first account on a fresh install becomes ADMIN).'}
          </p>

          <form onSubmit={submit} className="mt-6 space-y-4" noValidate>
            {mode === 'register' && (
              <Field label="Name" error={fieldErrors.name}>
                <input className={inputClass} value={form.name} onChange={set('name')} autoComplete="name" />
              </Field>
            )}
            <Field label="Email" error={fieldErrors.email}>
              <input className={inputClass} type="email" value={form.email} onChange={set('email')} autoComplete="email" />
            </Field>
            <Field label="Password" error={fieldErrors.password}>
              <input className={inputClass} type="password" value={form.password} onChange={set('password')} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} />
            </Field>
            <ErrorAlert error={error} />
            <Button type="submit" loading={busy} className="w-full">
              {mode === 'login' ? 'Sign in' : 'Create account'}
            </Button>
          </form>

          <p className="mt-4 text-center text-sm text-slate-500">
            {mode === 'login' ? "Don't have an account? " : 'Already registered? '}
            <button className="font-medium text-indigo-600 hover:underline" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(null); setFieldErrors({}); }}>
              {mode === 'login' ? 'Register' : 'Sign in'}
            </button>
          </p>

          <div className="mt-8 rounded-xl border border-dashed border-slate-300 p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              Demo accounts {USE_MOCK ? '(mock mode)' : '(after npm run seed)'}
            </div>
            <div className="mt-2 flex gap-2">
              {DEMO.map((d) => (
                <Button key={d.label} type="button" variant="secondary" size="sm" onClick={() => { setMode('login'); setForm({ ...form, email: d.email, password: d.password }); }}>
                  {d.label}
                </Button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
