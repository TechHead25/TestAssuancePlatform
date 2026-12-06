import React, { useState } from 'react';
import { EmptyState } from '../components/common/EmptyState.js';
import { ShieldAlert, ShieldCheck, FileCode2 } from 'lucide-react';
import { FindingSeverity } from '@assurance/shared';

const severityTabs: { label: string; value: FindingSeverity | 'ALL'; count: number }[] = [
  { label: 'All Findings', value: 'ALL', count: 0 },
  { label: 'Critical', value: 'CRITICAL', count: 0 },
  { label: 'High', value: 'HIGH', count: 0 },
  { label: 'Medium', value: 'MEDIUM', count: 0 },
  { label: 'Low', value: 'LOW', count: 0 },
  { label: 'Info', value: 'INFO', count: 0 },
];

export const FindingsPage: React.FC = () => {
  const [activeTab, setActiveTab] = useState<string>('ALL');

  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-100">Findings Explorer</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Normalized security vulnerabilities, functional regressions, and performance breaches.
          </p>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex items-center gap-2 border-b border-slate-800 pb-2">
        {severityTabs.map((tab) => (
          <button
            key={tab.value}
            onClick={() => setActiveTab(tab.value)}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors flex items-center gap-2 ${
              activeTab === tab.value
                ? 'bg-slate-800 text-emerald-400 border border-slate-700'
                : 'text-slate-400 hover:text-slate-200 hover:bg-slate-900'
            }`}
          >
            <span>{tab.label}</span>
            <span className="px-1.5 py-0.2 rounded-full text-[10px] bg-slate-900 text-slate-400">
              {tab.count}
            </span>
          </button>
        ))}
      </div>

      <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 flex items-start gap-3">
        <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
        <div className="text-xs text-slate-300">
          <p className="font-semibold text-slate-200">Zero-Mock Compliance & Schema Ready</p>
          <p className="mt-0.5 text-slate-400">
            The platform strictly prohibits mock finding generation. The <strong>Normalized Finding Schema (v1.0.0)</strong> and SHA-256 fingerprinting utilities are ready in <code>@assurance/shared</code>. Findings will populate when real scanners execute in Phase 3.
          </p>
        </div>
      </div>

      <EmptyState
        icon={<ShieldAlert className="w-6 h-6 text-emerald-400" />}
        title="Zero Active Findings"
        description="No findings have been recorded because scanner integrations (Semgrep, Playwright, ZAP, Trivy, k6) are scheduled for subsequent phases."
        action={
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-800 text-xs font-medium text-slate-400 border border-slate-700">
            <FileCode2 className="w-3.5 h-3.5 text-emerald-400" />
            <span>Finding Schema v1.0.0 Validated</span>
          </div>
        }
      />
    </div>
  );
};
