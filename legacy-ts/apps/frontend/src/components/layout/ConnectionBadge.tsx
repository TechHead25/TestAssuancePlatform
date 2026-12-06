import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { getReadinessApi } from '../../api/system.api.js';
import { Activity, AlertTriangle, CheckCircle2 } from 'lucide-react';

export const ConnectionBadge: React.FC = () => {
  const { data, isError, isLoading } = useQuery({
    queryKey: ['system-readiness'],
    queryFn: getReadinessApi,
    refetchInterval: 10000, // Poll every 10 seconds
    retry: 1,
  });

  if (isLoading) {
    return (
      <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-800 text-slate-400 border border-slate-700">
        <Activity className="w-3.5 h-3.5 animate-pulse text-amber-400" />
        <span>Checking backend...</span>
      </div>
    );
  }

  if (isError || !data || data.status !== 'ready') {
    return (
      <div
        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-rose-950/60 text-rose-300 border border-rose-800/60"
        title={data ? `MongoDB: ${data.components.mongodb.status}, Redis: ${data.components.redis.status}` : 'Cannot reach backend service'}
      >
        <AlertTriangle className="w-3.5 h-3.5 text-rose-400" />
        <span>Backend Offline</span>
      </div>
    );
  }

  const mongoLatency = data.components.mongodb.latencyMs ?? 0;
  const redisLatency = data.components.redis.latencyMs ?? 0;

  return (
    <div
      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-950/50 text-emerald-300 border border-emerald-800/60"
      title={`MongoDB: ${mongoLatency}ms, Redis: ${redisLatency}ms`}
    >
      <span className="relative flex h-2 w-2">
        <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
        <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-500"></span>
      </span>
      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
      <span>Online (v{data.version})</span>
    </div>
  );
};
