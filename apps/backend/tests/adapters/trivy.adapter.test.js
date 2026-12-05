import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { ErrorCode, isNormalizedFinding } from '@assurance/shared';
import { TrivyAdapter } from '../../src/adapters/TrivyAdapter.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const fakeTrivy = path.join(here, 'fixtures', 'fake-trivy.js');

/** Spawns the fake trivy script instead of the real binary, capturing argv. */
function fakeSpawn(mode, extraEnv = {}) {
  const calls = [];
  const fn = (cmd, args, opts) => {
    calls.push({ cmd, args });
    return spawn(process.execPath, [fakeTrivy, ...args], { ...opts, env: { ...opts.env, FAKE_TRIVY_MODE: mode, ...extraEnv } });
  };
  fn.calls = calls;
  return fn;
}

const isAlive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

describe('TrivyAdapter', () => {
  it('spawns trivy with JSON output and normalizes the report', async () => {
    const spawnFn = fakeSpawn('ok');
    const adapter = new TrivyAdapter({ spawn: spawnFn });
    const findings = await adapter.execute({
      targetUrl: 'https://github.com/example/shop',
      config: { scanType: 'repo', severities: ['critical', 'high', 'bogus'] },
      signal: new AbortController().signal,
    });
    expect(findings).toHaveLength(5);
    expect(findings.every(isNormalizedFinding)).toBe(true);
    expect(spawnFn.calls[0].cmd).toBe('trivy');
    expect(spawnFn.calls[0].args).toEqual([
      'repo', '--format', 'json', '--quiet', '--scanners', 'vuln,secret,misconfig', '--severity', 'CRITICAL,HIGH', '--', 'https://github.com/example/shop',
    ]);
  });

  it('builds image scan args and rejects option-injection', () => {
    const a = new TrivyAdapter();
    expect(a.buildTrivyArgs('https://x.test', { scanType: 'image', image: 'nginx:1.25' }).slice(-2)).toEqual(['--', 'nginx:1.25']);
    expect(() => a.buildTrivyArgs('https://x.test', { scanType: 'image', image: '--help' })).toThrow();
    expect(() => a.buildTrivyArgs('https://x.test', { scanType: 'fs' })).toThrow(/Unsupported/);
  });

  it('kills the OS process immediately when the signal aborts', async () => {
    const pidFile = path.join(os.tmpdir(), `fake-trivy-${process.pid}-${Date.now()}.pid`);
    const adapter = new TrivyAdapter({ spawn: fakeSpawn('hang', { FAKE_TRIVY_PIDFILE: pidFile }) });
    const controller = new AbortController();
    const pending = adapter.execute({ targetUrl: 'https://github.com/x/y', signal: controller.signal });
    // wait for the child to start
    for (let i = 0; i < 100 && !fs.existsSync(pidFile); i += 1) await new Promise((r) => setTimeout(r, 50));
    const pid = Number(fs.readFileSync(pidFile, 'utf8'));
    expect(isAlive(pid)).toBe(true);
    const t0 = Date.now();
    controller.abort('CANCELLED');
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(Date.now() - t0).toBeLessThan(2000);
    await new Promise((r) => setTimeout(r, 200));
    expect(isAlive(pid)).toBe(false);
    fs.rmSync(pidFile, { force: true });
  });

  it('classifies network failures as transient', async () => {
    const adapter = new TrivyAdapter({ spawn: fakeSpawn('fail') });
    await expect(adapter.execute({ targetUrl: 'https://github.com/x/y', signal: new AbortController().signal })).rejects.toMatchObject({
      name: 'AdapterError',
      transient: true,
      code: ErrorCode.TRANSIENT_ERROR,
    });
  });

  it('reports a missing binary as a permanent TOOL_NOT_INSTALLED error', async () => {
    const adapter = new TrivyAdapter({ trivyBin: 'definitely-not-a-real-trivy-binary' });
    await expect(adapter.execute({ targetUrl: 'https://github.com/x/y', signal: new AbortController().signal })).rejects.toMatchObject({
      code: ErrorCode.TOOL_NOT_INSTALLED,
      transient: false,
    });
  });
});
