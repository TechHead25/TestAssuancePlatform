import { describe, expect, it, beforeEach } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AdapterType, RunStatus, createNormalizedFinding } from '@assurance/shared';
import FindingsTable from '../src/components/FindingsTable.jsx';
import RunStatusBadge from '../src/components/RunStatusBadge.jsx';
import { mockApi } from '../src/api/mockAdapter.js';
import { buildHtmlReport, buildJsonReport } from '../src/lib/report.js';

const run = {
  id: 'r1',
  targetUrl: 'https://example.com/',
  adapterType: AdapterType.PLAYWRIGHT,
  status: RunStatus.SUCCEEDED,
  findings: [
    createNormalizedFinding({ toolName: 'trivy', title: 'Critical CVE', severity: 'CRITICAL', category: 'VULNERABILITY', evidence: 'pkg@1.0' }),
    createNormalizedFinding({ toolName: 'playwright', title: 'Missing CSP <script>', severity: 'MEDIUM', category: 'SECURITY_HEADER' }),
    createNormalizedFinding({ toolName: 'playwright', title: 'Summary', severity: 'INFO' }),
  ],
};

describe('FindingsTable', () => {
  it('filters by severity and expands evidence', () => {
    render(<FindingsTable run={run} />);
    expect(screen.getAllByTestId('finding-row')).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: /CRITICAL/ }));
    expect(screen.getAllByTestId('finding-row')).toHaveLength(2);
    fireEvent.click(screen.getByText('Summary'));
    expect(screen.getByText('Remediation')).toBeInTheDocument();
  });

  it('searches findings', () => {
    render(<FindingsTable run={run} />);
    fireEvent.change(screen.getByLabelText('Search findings'), { target: { value: 'cve' } });
    expect(screen.getAllByTestId('finding-row')).toHaveLength(1);
  });
});

describe('RunStatusBadge', () => {
  it('shows CANCELLING while a cancel is pending', () => {
    render(<RunStatusBadge status={RunStatus.RUNNING} cancelRequested />);
    expect(screen.getByTestId('run-status')).toHaveTextContent('CANCELLING');
  });
});

describe('reports', () => {
  it('builds JSON and escaped HTML reports', () => {
    const json = buildJsonReport(run);
    expect(json.summary.total).toBe(3);
    const html = buildHtmlReport(run);
    expect(html).toContain('Missing CSP &lt;script&gt;');
    expect(html).not.toContain('<script>');
  });
});

describe('mockAdapter', () => {
  beforeEach(() => mockApi.__reset());

  it('enforces idempotency keys and SSRF rules like the real API', async () => {
    await mockApi.login('admin@assurance.test', 'Admin@12345');
    const { projects } = await mockApi.listProjects();
    const body = { projectId: projects[0].id, targetId: projects[0].targets[0].id, adapterType: 'PLAYWRIGHT', idempotencyKey: crypto.randomUUID() };
    const a = await mockApi.createRun(body);
    const b = await mockApi.createRun(body);
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.run.id).toBe(a.run.id);
    await expect(mockApi.addTarget(projects[0].id, { url: 'http://169.254.169.254/' })).rejects.toMatchObject({ status: 400, code: 'SSRF_BLOCKED' });
  });

  it('blocks testers from admin actions', async () => {
    await mockApi.login('tester@assurance.test', 'Tester@12345');
    await expect(mockApi.createProject({ name: 'X' })).rejects.toMatchObject({ status: 403 });
  });
});
