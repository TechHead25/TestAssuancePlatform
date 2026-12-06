import { describe, it, expect } from 'vitest';
import { computeFindingFingerprint } from '../src/utils/fingerprint.js';

describe('computeFindingFingerprint', () => {
  it('should return a 64-character hex SHA-256 fingerprint', () => {
    const hash = computeFindingFingerprint({
      toolName: 'semgrep',
      ruleId: 'javascript.express.security.audit.xss',
      normalizedPath: 'apps/backend/src/routes/users.ts',
      signature: 'res.send(req.query.input)',
    });

    expect(hash).toHaveLength(64);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('should be deterministic for identical inputs', () => {
    const params = {
      toolName: 'semgrep',
      ruleId: 'sql-injection',
      normalizedPath: 'src/db.ts',
      signature: 'SELECT * FROM users',
    };

    const hash1 = computeFindingFingerprint(params);
    const hash2 = computeFindingFingerprint(params);
    expect(hash1).toBe(hash2);
  });

  it('should normalize Windows backslashes in paths', () => {
    const hashWindows = computeFindingFingerprint({
      toolName: 'semgrep',
      ruleId: 'rule-1',
      normalizedPath: 'apps\\backend\\src\\file.ts',
      signature: 'code',
    });

    const hashPosix = computeFindingFingerprint({
      toolName: 'semgrep',
      ruleId: 'rule-1',
      normalizedPath: 'apps/backend/src/file.ts',
      signature: 'code',
    });

    expect(hashWindows).toBe(hashPosix);
  });

  it('should produce different hashes for different ruleIds', () => {
    const hashA = computeFindingFingerprint({
      toolName: 'semgrep',
      ruleId: 'rule-A',
      normalizedPath: 'src/file.ts',
    });
    const hashB = computeFindingFingerprint({
      toolName: 'semgrep',
      ruleId: 'rule-B',
      normalizedPath: 'src/file.ts',
    });

    expect(hashA).not.toBe(hashB);
  });
});
