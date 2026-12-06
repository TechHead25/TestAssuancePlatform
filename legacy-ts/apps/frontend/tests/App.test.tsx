import { describe, it, expect, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { App } from '../src/App.js';

// Mock system API to avoid network failure during component test
vi.mock('../src/api/system.api.js', () => ({
  getReadinessApi: vi.fn().mockResolvedValue({
    status: 'ready',
    timestamp: new Date().toISOString(),
    version: '0.1.0',
    components: {
      mongodb: { status: 'connected', latencyMs: 5 },
      redis: { status: 'connected', latencyMs: 2 },
    },
  }),
  getLivenessApi: vi.fn().mockResolvedValue({
    status: 'ok',
    uptimeSeconds: 120,
    timestamp: new Date().toISOString(),
    version: '0.1.0',
  }),
}));

// Mock auth API initial silent refresh to simulate unauthenticated initial state
vi.mock('../src/api/auth.api.js', () => ({
  refreshApi: vi.fn().mockRejectedValue(new Error('No token')),
  loginApi: vi.fn(),
  registerApi: vi.fn(),
  logoutApi: vi.fn(),
  getMeApi: vi.fn(),
}));

describe('Frontend Application Shell', () => {
  it('renders login screen when unauthenticated', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Sign in to Platform/i)).toBeInTheDocument();
    });

    expect(screen.getByPlaceholderText(/engineer@company.internal/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Sign In/i })).toBeInTheDocument();
  });

  it('renders registration navigation link', async () => {
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Create an account/i)).toBeInTheDocument();
    });
  });
});
