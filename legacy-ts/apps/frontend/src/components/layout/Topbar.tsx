import React from 'react';
import { useAuth } from '../../context/AuthContext.js';
import { ConnectionBadge } from './ConnectionBadge.js';
import { LogOut, User as UserIcon } from 'lucide-react';

export const Topbar: React.FC = () => {
  const { user, logout } = useAuth();

  return (
    <header className="h-16 px-6 bg-slate-900/60 backdrop-blur border-b border-slate-800/80 flex items-center justify-between shrink-0">
      <div className="flex items-center gap-4">
        <ConnectionBadge />
      </div>

      <div className="flex items-center gap-4">
        {user && (
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-800/80 border border-slate-700/60">
              <UserIcon className="w-4 h-4 text-slate-400" />
              <div className="text-left">
                <p className="text-xs font-semibold text-slate-200">{user.fullName}</p>
                <p className="text-[10px] text-slate-400">{user.email}</p>
              </div>
              <span className="ml-2 px-1.5 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-300 border border-emerald-500/30">
                {user.role}
              </span>
            </div>

            <button
              onClick={() => logout()}
              title="Sign out of your session"
              className="p-2 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-slate-800/80 transition-colors"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>
    </header>
  );
};
