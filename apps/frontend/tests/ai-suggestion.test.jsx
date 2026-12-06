import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { AdapterType, RunStatus, createNormalizedFinding } from '@assurance/shared';

const suggestFix = vi.fn(async () => ({ suggestion: { text: '## How to fix\nUse parameterized queries.', model: 'claude-opus-5-5', cached: false } }));
vi.mock('../src/api/client.js', () => ({ api: { aiStatus: async () => ({ enabled: true, model: 'claude-opus-5-5' }), suggestFix } }));
vi.mock('../src/context/AuthContext.jsx', () => ({ useOptionalAuth: () => ({ user: { role: 'TESTER' } }) }));

const { default: FindingsTable } = await import('../src/components/FindingsTable.jsx');

const run = {
  id: 'r1',
  targetUrl: 'https://github.com/x/y',
  adapterType: AdapterType.TRIVY,
  status: RunStatus.SUCCEEDED,
  findings: [createNormalizedFinding({ toolName: 'semgrep', title: 'SQL injection', severity: 'HIGH', category: 'CODE_ISSUE', ruleId: 'sqli' })],
};

describe('AI suggestion', () => {
  it('asks the API for the expanded finding and shows the answer with a caveat', async () => {
    render(<FindingsTable run={run} />);
    fireEvent.click(screen.getByText('SQL injection'));
    fireEvent.click(await screen.findByRole('button', { name: /Explain & suggest fix/ }));
    expect(await screen.findByText(/Use parameterized queries/)).toBeTruthy();
    expect(suggestFix).toHaveBeenCalledWith('r1', run.findings[0].id, { refresh: false });
    expect(screen.getByText(/AI output can be wrong/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Regenerate/ })).toBeTruthy();
  });
});
