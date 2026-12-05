import { describe, expect, it } from 'vitest';
import {
  AdapterType,
  RunStatus,
  Severity,
  canTransition,
  countBySeverity,
  createJobPayload,
  createNormalizedFinding,
  isNormalizedFinding,
  jobIdFor,
  normalizeSeverity,
  validateCreateRun,
  validateTargetUrlSyntax,
} from '../src/index.js';

describe('constants', () => {
  it('freezes enums', () => {
    expect(Object.isFrozen(RunStatus)).toBe(true);
    expect(Object.keys(Severity)).toEqual(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW', 'INFO']);
  });
  it('enforces the state machine', () => {
    expect(canTransition(RunStatus.QUEUED, RunStatus.RUNNING)).toBe(true);
    expect(canTransition(RunStatus.SUCCEEDED, RunStatus.RUNNING)).toBe(false);
    expect(canTransition(RunStatus.RUNNING, RunStatus.QUEUED)).toBe(true);
  });
});

describe('api.contract', () => {
  it('validates URLs syntactically', () => {
    expect(validateTargetUrlSyntax('https://example.com')).toBeNull();
    expect(validateTargetUrlSyntax('ftp://example.com')).toMatch(/http/);
    expect(validateTargetUrlSyntax('https://u:p@example.com')).toMatch(/credentials/);
  });
  it('requires a UUID idempotency key', () => {
    const base = { projectId: 'p', targetId: 't', adapterType: AdapterType.PLAYWRIGHT };
    expect(validateCreateRun({ ...base, idempotencyKey: 'nope' }).valid).toBe(false);
    expect(validateCreateRun({ ...base, idempotencyKey: crypto.randomUUID() }).valid).toBe(true);
  });
  it('counts severities', () => {
    const c = countBySeverity([{ severity: 'HIGH' }, { severity: 'HIGH' }, { severity: 'INFO' }]);
    expect(c).toMatchObject({ HIGH: 2, INFO: 1, total: 3 });
  });
});

describe('job.contract', () => {
  it('builds a valid payload', () => {
    const p = createJobPayload({
      runId: 'r1',
      projectId: 'p1',
      targetUrl: 'https://example.com',
      adapterType: AdapterType.TRIVY,
    });
    expect(p).toMatchObject({ version: 1, runId: 'r1', config: {} });
    expect(jobIdFor('r1', 2)).toBe('run-r1-a2');
  });
  it('rejects invalid payloads', () => {
    expect(() => createJobPayload({ runId: 'r', projectId: 'p', targetUrl: 'x', adapterType: 'X' })).toThrow();
  });
});

describe('adapter.contract', () => {
  it('normalizes findings', () => {
    const f = createNormalizedFinding({ toolName: 'trivy', title: 'CVE', severity: 'moderate' });
    expect(isNormalizedFinding(f)).toBe(true);
    expect(f.severity).toBe(Severity.MEDIUM);
    expect(normalizeSeverity('error')).toBe(Severity.HIGH);
  });
});
