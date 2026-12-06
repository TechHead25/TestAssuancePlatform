import { describe, it, expect } from 'vitest';
import {
  TEST_RUN_STATUS,
  isValidRunTransition,
  isTerminalRunStatus,
} from '../src/types/run.types.js';
import { createTestRunSchema } from '../src/schemas/run.schema.js';

describe('Test Run Lifecycle & State Machine Rules', () => {
  it('validates test run input schema', () => {
    const validRun = {
      targetUrl: 'https://staging.internal.net/api/v1',
      targetBranch: 'feature/auth-hardening',
      targetCommitSha: 'a1b2c3d4e5f6',
      idempotencyKey: 'idem-12345',
    };

    const parsed = createTestRunSchema.safeParse(validRun);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.jobType).toBe('ORCHESTRATION_LIFECYCLE_TEST');
    }
  });

  it('rejects invalid commit SHA or non-HTTP target URL', () => {
    const invalidSha = createTestRunSchema.safeParse({
      targetUrl: 'https://staging.internal.net',
      targetCommitSha: 'not-a-hex!',
    });
    expect(invalidSha.success).toBe(false);

    const nonHttp = createTestRunSchema.safeParse({
      targetUrl: 'ftp://ftp.example.com/files',
    });
    expect(nonHttp.success).toBe(false);
  });

  it('enforces valid transitions from QUEUED', () => {
    expect(isValidRunTransition(TEST_RUN_STATUS.QUEUED, TEST_RUN_STATUS.RUNNING)).toBe(true);
    expect(isValidRunTransition(TEST_RUN_STATUS.QUEUED, TEST_RUN_STATUS.CANCELLED)).toBe(true);

    // Invalid transitions directly from QUEUED
    expect(isValidRunTransition(TEST_RUN_STATUS.QUEUED, TEST_RUN_STATUS.SUCCEEDED)).toBe(false);
    expect(isValidRunTransition(TEST_RUN_STATUS.QUEUED, TEST_RUN_STATUS.FAILED)).toBe(false);
  });

  it('enforces valid transitions from RUNNING', () => {
    expect(isValidRunTransition(TEST_RUN_STATUS.RUNNING, TEST_RUN_STATUS.SUCCEEDED)).toBe(true);
    expect(isValidRunTransition(TEST_RUN_STATUS.RUNNING, TEST_RUN_STATUS.FAILED)).toBe(true);
    expect(isValidRunTransition(TEST_RUN_STATUS.RUNNING, TEST_RUN_STATUS.CANCELLED)).toBe(true);

    // Cannot go back to QUEUED
    expect(isValidRunTransition(TEST_RUN_STATUS.RUNNING, TEST_RUN_STATUS.QUEUED)).toBe(false);
  });

  it('strictly prohibits transitions from terminal states', () => {
    const terminalStates = [
      TEST_RUN_STATUS.SUCCEEDED,
      TEST_RUN_STATUS.FAILED,
      TEST_RUN_STATUS.CANCELLED,
    ];

    for (const term of terminalStates) {
      expect(isTerminalRunStatus(term)).toBe(true);

      for (const targetState of Object.values(TEST_RUN_STATUS)) {
        expect(isValidRunTransition(term, targetState)).toBe(false);
      }
    }
  });
});
