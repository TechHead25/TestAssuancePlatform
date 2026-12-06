import React from 'react';
import { EmptyState } from '../components/common/EmptyState.js';
import { GitFork, Network, Layers } from 'lucide-react';

export const DependencyGraphPage: React.FC = () => {
  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-100">Dependency Graph & Impact Analysis</h1>
          <p className="text-sm text-slate-400 mt-0.5">
            Static AST module mapping and dependency-aware regression test selection.
          </p>
        </div>
      </div>

      <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 flex items-start gap-3">
        <Network className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
        <div className="text-xs text-slate-300">
          <p className="font-semibold text-slate-200">Scheduled for Phase 5</p>
          <p className="mt-0.5 text-slate-400">
            Phase 5 will introduce the AST import parser, source-change git diff ingestion, and intelligent regression test selection (RTS) to eliminate redundant test execution.
          </p>
        </div>
      </div>

      <EmptyState
        icon={<GitFork className="w-6 h-6 text-emerald-400" />}
        title="Dependency Graph Unpopulated"
        description="Source code dependency graphs and test impact trees will be generated upon connecting repositories in Phase 5."
        action={
          <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-slate-800 text-xs font-medium text-slate-400 border border-slate-700">
            <Layers className="w-3.5 h-3.5 text-emerald-400" />
            <span>AST Traversal Engine: Planned for Phase 5</span>
          </div>
        }
      />
    </div>
  );
};
