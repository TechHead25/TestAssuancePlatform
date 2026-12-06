import React from 'react';
import { useAuth } from '../context/AuthContext.js';
import { useQuery } from '@tanstack/react-query';
import { getReadinessApi } from '../api/system.api.js';
import {
  ShieldCheck,
  Server,
  Database,
  Layers,
  ArrowRight,
  CheckCircle2,
  AlertCircle,
  FileCode2,
} from 'lucide-react';
import { Link } from 'react-router-dom';

export const OverviewPage: React.FC = () => {
  const { user } = useAuth();
  const { data: readiness, isLoading } = useQuery({
    queryKey: ['system-readiness'],
    queryFn: getReadinessApi,
  });

  return (
    <div className="space-y-8 max-w-7xl mx-auto">
      {/* Welcome Hero */}
      <div className="p-6 rounded-2xl bg-gradient-to-r from-slate-900 via-slate-900 to-emerald-950/40 border border-slate-800">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2 text-emerald-400 text-xs font-semibold uppercase tracking-wider mb-1">
              <ShieldCheck className="w-4 h-4" />
              <span>Phase 1 Verified Environment</span>
            </div>
            <h1 className="text-2xl font-bold text-slate-100">
              Welcome back, {user?.fullName}
            </h1>
            <p className="text-sm text-slate-400 mt-1 max-w-2xl">
              End-to-End Application Assurance and Security Testing Platform. Local shell, authentication, and database orchestration are operational.
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Link
              to="/projects"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-600 text-slate-950 font-semibold text-sm transition-colors"
            >
              <span>Explore Projects</span>
              <ArrowRight className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </div>

      {/* Live Infrastructure Status Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Backend API */}
        <div className="p-5 rounded-xl bg-slate-900/70 border border-slate-800 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Backend API</span>
            <Server className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-4">
            <div className="flex items-center gap-2">
              <span className="w-2.5 h-2.5 rounded-full bg-emerald-500"></span>
              <span className="text-lg font-bold text-slate-100">Express REST</span>
            </div>
            <p className="text-xs text-slate-400 mt-1">Port 4000 / OpenAPI 3.0</p>
          </div>
        </div>

        {/* MongoDB Status */}
        <div className="p-5 rounded-xl bg-slate-900/70 border border-slate-800 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Durable Store</span>
            <Database className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-4">
            <div className="flex items-center gap-2">
              {isLoading ? (
                <span className="text-xs text-slate-400">Checking...</span>
              ) : readiness?.components.mongodb.status === 'connected' ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  <span className="text-lg font-bold text-slate-100">MongoDB 7</span>
                </>
              ) : (
                <>
                  <AlertCircle className="w-4 h-4 text-rose-400" />
                  <span className="text-lg font-bold text-rose-300">Disconnected</span>
                </>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Latency: {readiness?.components.mongodb.latencyMs ?? 0}ms
            </p>
          </div>
        </div>

        {/* Redis Status */}
        <div className="p-5 rounded-xl bg-slate-900/70 border border-slate-800 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Queue Broker</span>
            <Layers className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-4">
            <div className="flex items-center gap-2">
              {isLoading ? (
                <span className="text-xs text-slate-400">Checking...</span>
              ) : readiness?.components.redis.status === 'connected' ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                  <span className="text-lg font-bold text-slate-100">Redis 7</span>
                </>
              ) : (
                <>
                  <AlertCircle className="w-4 h-4 text-rose-400" />
                  <span className="text-lg font-bold text-rose-300">Disconnected</span>
                </>
              )}
            </div>
            <p className="text-xs text-slate-400 mt-1">
              Latency: {readiness?.components.redis.latencyMs ?? 0}ms (BullMQ Ready)
            </p>
          </div>
        </div>

        {/* RBAC Session */}
        <div className="p-5 rounded-xl bg-slate-900/70 border border-slate-800 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-400">Security Context</span>
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-4">
            <span className="inline-block px-2 py-0.5 rounded text-xs font-bold bg-emerald-500/10 text-emerald-300 border border-emerald-500/30">
              Role: {user?.role}
            </span>
            <p className="text-xs text-slate-400 mt-1">Argon2id + JWT + Rotating Refresh</p>
          </div>
        </div>
      </div>

      {/* Architecture & Phased Progress Section */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 p-6 rounded-xl bg-slate-900/50 border border-slate-800 space-y-4">
          <h2 className="text-base font-semibold text-slate-100 flex items-center gap-2">
            <FileCode2 className="w-5 h-5 text-emerald-400" />
            <span>Phased Engineering Status</span>
          </h2>
          <div className="space-y-3">
            <div className="p-4 rounded-lg bg-emerald-950/20 border border-emerald-800/40 flex items-start gap-3">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-sm font-semibold text-emerald-200">Phase 0: Architecture & Threat Model</p>
                <p className="text-xs text-slate-400 mt-0.5">Approved. System boundaries, STRIDE analysis, and finding schemas established.</p>
              </div>
            </div>

            <div className="p-4 rounded-lg bg-emerald-950/30 border border-emerald-700/60 flex items-start gap-3">
              <span className="relative flex h-3 w-3 shrink-0 mt-1">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500"></span>
              </span>
              <div>
                <p className="text-sm font-semibold text-emerald-300">Phase 1: Foundation & Application Shell (Current)</p>
                <p className="text-xs text-slate-400 mt-0.5">Active. React dashboard, Express backend, MongoDB, Redis, Argon2id auth, and health probes running.</p>
              </div>
            </div>

            <div className="p-4 rounded-lg bg-slate-800/30 border border-slate-800 flex items-start gap-3">
              <span className="w-3 h-3 rounded-full bg-slate-600 shrink-0 mt-1"></span>
              <div>
                <p className="text-sm font-semibold text-slate-300">Phase 2: Test-Run Lifecycle & BullMQ Worker</p>
                <p className="text-xs text-slate-500 mt-0.5">Upcoming. Project creation, scan profiles, asynchronous execution queue, and safe cancellation.</p>
              </div>
            </div>
          </div>
        </div>

        {/* Quick Links / Docs */}
        <div className="p-6 rounded-xl bg-slate-900/50 border border-slate-800 flex flex-col justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-100 mb-2">API Documentation</h2>
            <p className="text-xs text-slate-400 mb-4">
              Interactive OpenAPI 3.0 specification is available for local testing and CI/CD integration.
            </p>
            <a
              href="http://localhost:4000/api/docs"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 transition-colors"
            >
              <span>Open Swagger UI</span>
              <ArrowRight className="w-3.5 h-3.5 text-emerald-400" />
            </a>
          </div>

          <div className="mt-6 pt-4 border-t border-slate-800/80 text-[11px] text-slate-500">
            Zero-Mock Compliance: No simulated findings are presented in scan views.
          </div>
        </div>
      </div>
    </div>
  );
};
