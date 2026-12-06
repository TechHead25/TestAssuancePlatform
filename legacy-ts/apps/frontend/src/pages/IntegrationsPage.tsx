import React from 'react';
import { Search, Terminal, Zap, Package, Gauge } from 'lucide-react';

const integrations = [
  {
    name: 'Semgrep',
    category: 'Static Analysis (SAST)',
    phase: 'Phase 3',
    icon: Search,
    description: 'Fast, lightweight static analysis scanning code repositories for security vulnerabilities, secrets, and anti-patterns.',
    isolation: 'CLI / Docker Sandbox with read-only root and dropped capabilities.',
  },
  {
    name: 'Playwright',
    category: 'End-to-End Functional (E2E)',
    phase: 'Phase 3',
    icon: Terminal,
    description: 'Cross-browser automated functional testing capturing failure screenshots, console logs, and step execution traces.',
    isolation: 'Ephemeral container sandbox with tmpfs storage.',
  },
  {
    name: 'OWASP ZAP',
    category: 'Dynamic Application Security (DAST)',
    phase: 'Phase 4',
    icon: Zap,
    description: 'Active and baseline dynamic vulnerability scanning with strict SSRF defenses and whitelisted target validation.',
    isolation: 'Isolated network namespace; internal IPs and cloud metadata blocked.',
  },
  {
    name: 'Trivy',
    category: 'SCA & Container Security',
    phase: 'Phase 4',
    icon: Package,
    description: 'Comprehensive vulnerability scanner for dependency manifests, container images, and software supply chain components.',
    isolation: 'Container runner with offline vulnerability DB cache.',
  },
  {
    name: 'k6',
    category: 'Performance & Load Testing',
    phase: 'Phase 4',
    icon: Gauge,
    description: 'Modern load testing tool measuring p50, p90, p95 latency percentiles and error rates under configurable concurrency.',
    isolation: 'Controlled virtual user bounds and strict timeout caps.',
  },
];

export const IntegrationsPage: React.FC = () => {
  return (
    <div className="space-y-6 max-w-7xl mx-auto">
      <div>
        <h1 className="text-xl font-bold text-slate-100">Scanner Integrations</h1>
        <p className="text-sm text-slate-400 mt-0.5">
          Orchestrated functional, security, and performance test engines.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        {integrations.map((tool) => {
          const Icon = tool.icon;
          return (
            <div
              key={tool.name}
              className="p-6 rounded-xl bg-slate-900/60 border border-slate-800 flex flex-col justify-between hover:border-slate-700 transition-colors"
            >
              <div>
                <div className="flex items-center justify-between mb-4">
                  <div className="w-10 h-10 rounded-lg bg-slate-800 border border-slate-700 flex items-center justify-center text-emerald-400">
                    <Icon className="w-5 h-5" />
                  </div>
                  <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-slate-800 text-slate-300 border border-slate-700">
                    {tool.phase}
                  </span>
                </div>
                <h3 className="text-base font-bold text-slate-100">{tool.name}</h3>
                <p className="text-xs font-semibold text-emerald-400 mt-0.5">{tool.category}</p>
                <p className="text-xs text-slate-400 mt-2 leading-relaxed">{tool.description}</p>
              </div>

              <div className="mt-6 pt-4 border-t border-slate-800/80 text-[11px] text-slate-500">
                <span className="font-semibold text-slate-400">Isolation:</span> {tool.isolation}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
