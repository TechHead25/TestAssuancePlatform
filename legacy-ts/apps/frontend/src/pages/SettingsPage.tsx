import React from 'react';
import { useAuth } from '../context/AuthContext.js';
import { ROLE_PERMISSIONS } from '@assurance/config';
import { ShieldCheck, User, Server } from 'lucide-react';

export const SettingsPage: React.FC = () => {
  const { user } = useAuth();
  const permissions = user ? ROLE_PERMISSIONS[user.role] || [] : [];

  return (
    <div className="space-y-8 max-w-5xl mx-auto">
      <div>
        <h1 className="text-xl font-bold text-slate-100">Settings & Security Profile</h1>
        <p className="text-sm text-slate-400 mt-0.5">
          Account identity, server-side RBAC authorization matrix, and local runtime configuration.
        </p>
      </div>

      {/* User Identity Card */}
      <div className="p-6 rounded-xl bg-slate-900/60 border border-slate-800 space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
            <User className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-100">User Identity</h2>
            <p className="text-xs text-slate-400">Authenticated via Argon2id hashed credentials</p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 text-xs">
          <div className="p-3 rounded-lg bg-slate-800/50 border border-slate-700/50">
            <span className="text-slate-400 block mb-1">Full Name</span>
            <span className="font-semibold text-slate-200">{user?.fullName}</span>
          </div>
          <div className="p-3 rounded-lg bg-slate-800/50 border border-slate-700/50">
            <span className="text-slate-400 block mb-1">Email Address</span>
            <span className="font-semibold text-slate-200">{user?.email}</span>
          </div>
          <div className="p-3 rounded-lg bg-slate-800/50 border border-slate-700/50">
            <span className="text-slate-400 block mb-1">Assigned Role</span>
            <span className="font-bold text-emerald-400">{user?.role}</span>
          </div>
          <div className="p-3 rounded-lg bg-slate-800/50 border border-slate-700/50">
            <span className="text-slate-400 block mb-1">Organization ID</span>
            <span className="font-mono text-slate-300">{user?.organizationId}</span>
          </div>
        </div>
      </div>

      {/* RBAC Matrix Card */}
      <div className="p-6 rounded-xl bg-slate-900/60 border border-slate-800 space-y-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-100">Role-Based Access Control (RBAC)</h2>
            <p className="text-xs text-slate-400">
              Server-enforced permissions for role: <span className="font-semibold text-emerald-300">{user?.role}</span>
            </p>
          </div>
        </div>

        <div className="border border-slate-800 rounded-lg overflow-hidden">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-800/80 text-slate-400 font-semibold border-b border-slate-800">
              <tr>
                <th className="py-2.5 px-4">Permission Token</th>
                <th className="py-2.5 px-4">Authorization Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {permissions.map((perm) => (
                <tr key={perm} className="hover:bg-slate-800/30">
                  <td className="py-2.5 px-4 font-mono text-slate-300">{perm}</td>
                  <td className="py-2.5 px-4">
                    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                      Granted
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Local Environment Details */}
      <div className="p-6 rounded-xl bg-slate-900/60 border border-slate-800 space-y-3">
        <div className="flex items-center gap-3">
          <Server className="w-5 h-5 text-slate-400" />
          <h2 className="text-base font-bold text-slate-100">Local Architecture</h2>
        </div>
        <p className="text-xs text-slate-400 leading-relaxed">
          Application running in <strong>development mode</strong> on Windows. MongoDB and Redis managed via Docker Compose. Access tokens are stored exclusively in in-memory state with rotating HTTP-only refresh tokens.
        </p>
      </div>
    </div>
  );
};
