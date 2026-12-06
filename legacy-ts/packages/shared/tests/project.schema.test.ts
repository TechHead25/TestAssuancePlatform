import { describe, it, expect } from 'vitest';
import {
  createProjectSchema,
  updateProjectSchema,
  isTargetWhitelisted,
} from '../src/schemas/project.schema.js';

describe('Project Schemas & Whitelisting Validation', () => {
  it('validates a correct project creation payload', () => {
    const validData = {
      name: 'Alpha Assurance Engine',
      description: 'Core web service testing repository',
      repositoryUrl: 'https://github.com/my-org/alpha-service',
      defaultBranch: 'main',
      targetWhitelist: ['api.staging.example.com', '127.0.0.1:3000', 'localhost'],
    };

    const parsed = createProjectSchema.safeParse(validData);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.name).toBe('Alpha Assurance Engine');
      expect(parsed.data.targetWhitelist).toEqual([
        'api.staging.example.com',
        '127.0.0.1:3000',
        'localhost',
      ]);
    }
  });

  it('normalizes target whitelist entries by stripping protocol and path', () => {
    const data = {
      name: 'Beta Service',
      repositoryUrl: 'https://github.com/my-org/beta',
      targetWhitelist: ['https://staging.myapp.com/api/v1', 'http://localhost:8080/'],
    };

    const parsed = createProjectSchema.safeParse(data);
    expect(parsed.success).toBe(true);
    if (parsed.success) {
      expect(parsed.data.targetWhitelist).toEqual([
        'staging.myapp.com',
        'localhost:8080',
      ]);
    }
  });

  it('rejects empty or invalid project name', () => {
    const result = createProjectSchema.safeParse({
      name: 'a', // too short (< 2)
      repositoryUrl: 'https://github.com/my-org/beta',
      targetWhitelist: ['example.com'],
    });
    expect(result.success).toBe(false);
  });

  it('rejects empty target whitelist', () => {
    const result = createProjectSchema.safeParse({
      name: 'Beta Service',
      repositoryUrl: 'https://github.com/my-org/beta',
      targetWhitelist: [], // minimum 1 required
    });
    expect(result.success).toBe(false);
  });

  it('isTargetWhitelisted checks target URL strictly against authorized entries', () => {
    const whitelist = ['staging.internal.net', 'localhost:4000', 'api.test.org'];

    // Valid URLs matching whitelist entries
    expect(isTargetWhitelisted('https://staging.internal.net/health', whitelist)).toBe(true);
    expect(isTargetWhitelisted('http://localhost:4000/api/v1', whitelist)).toBe(true);
    expect(isTargetWhitelisted('https://api.test.org/auth/login', whitelist)).toBe(true);

    // Invalid / Non-whitelisted targets
    expect(isTargetWhitelisted('https://evil.com/exploit', whitelist)).toBe(false);
    expect(isTargetWhitelisted('https://internal.net/health', whitelist)).toBe(false);
    expect(isTargetWhitelisted('http://localhost:8080/api', whitelist)).toBe(false);
    expect(isTargetWhitelisted('not-a-valid-url', whitelist)).toBe(false);

    // Subdomain confusion prevention:
    expect(isTargetWhitelisted('https://evil-staging.internal.net', whitelist)).toBe(false);
    expect(isTargetWhitelisted('https://staging.internal.net.evil.com', whitelist)).toBe(false);

    // Port security: host whitelist without port rejects non-standard ports (e.g. SSH / internal admin)
    expect(isTargetWhitelisted('http://staging.internal.net:22/ssh', whitelist)).toBe(false);
    expect(isTargetWhitelisted('http://staging.internal.net:8080/admin', whitelist)).toBe(false);

    // Protocol enforcement: rejects non-http(s)
    expect(isTargetWhitelisted('ftp://staging.internal.net', whitelist)).toBe(false);
    expect(isTargetWhitelisted('file:///etc/passwd', whitelist)).toBe(false);
  });
});
