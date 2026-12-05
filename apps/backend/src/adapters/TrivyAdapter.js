/**
 * [AYUSHMAN] Security scanner adapter — spawns the real Trivy (or Semgrep) CLI.
 *
 * config: {
 *   scanner?:  'trivy' | 'semgrep'          (default 'trivy')
 *   scanType?: 'repo' | 'image'             (trivy only, default 'repo')
 *   image?:    string                       (required when scanType = 'image', e.g. 'nginx:1.25')
 *   severities?: string[]                   (trivy --severity filter, default all)
 *   semgrepConfig?: string                  (default 'auto')
 * }
 *
 * For 'repo' scans the run's target URL must be a public git repository URL
 * (e.g. https://github.com/OWASP/NodeGoat). ctx.signal is passed to
 * child_process.spawn, so the OS process is killed on cancellation or timeout.
 */
import { spawn as nodeSpawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AdapterError, AdapterType, ErrorCode, createAbortError } from '@assurance/shared';
import { normalizeSemgrepReport, normalizeTrivyReport } from './normalizer.js';

const MAX_OUTPUT = 64 * 1024 * 1024;
const TRANSIENT_STDERR = /(i\/o timeout|TLS handshake timeout|connection reset|TOOMANYREQUESTS|rate limit|temporary failure|503 Service|EOF|context deadline exceeded|Could not resolve host)/i;
const IMAGE_RE = /^[a-z0-9][a-z0-9._\-/:@]{0,254}$/i;

/**
 * Run a CLI and collect stdout. Rejects with AdapterError / AbortError.
 * Exported for tests.
 */
export function runCommand(cmd, args, { signal, spawn = nodeSpawn, okExitCodes = [0], cwd, env } = {}) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(createAbortError());
    let child;
    try {
      child = spawn(cmd, args, { signal, cwd, env: { ...process.env, ...env }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      return reject(err);
    }
    const out = [];
    let outLen = 0;
    let stderr = '';
    child.stdout.on('data', (d) => {
      outLen += d.length;
      if (outLen <= MAX_OUTPUT) out.push(d);
    });
    child.stderr.on('data', (d) => {
      stderr = (stderr + d.toString()).slice(-20_000);
    });
    child.on('error', (err) => {
      if (err.name === 'AbortError' || signal?.aborted) return reject(createAbortError());
      if (err.code === 'ENOENT') {
        return reject(new AdapterError(`"${cmd}" is not installed or not on PATH`, { code: ErrorCode.TOOL_NOT_INSTALLED, transient: false, cause: err }));
      }
      reject(new AdapterError(`Failed to start ${cmd}: ${err.message}`, { transient: false, cause: err }));
    });
    child.on('close', (code, sig) => {
      if (signal?.aborted) return reject(createAbortError());
      if (okExitCodes.includes(code)) return resolve({ stdout: Buffer.concat(out).toString('utf8'), stderr, code });
      const transient = TRANSIENT_STDERR.test(stderr);
      reject(
        new AdapterError(`${cmd} exited with code ${code ?? sig}: ${stderr.trim().split('\n').slice(-3).join(' | ') || 'no output'}`, {
          code: transient ? ErrorCode.TRANSIENT_ERROR : ErrorCode.ADAPTER_FAILED,
          transient,
        }),
      );
    });
  });
}

function parseJson(stdout, tool) {
  const start = stdout.indexOf('{');
  if (start < 0) throw new AdapterError(`${tool} produced no JSON output`, { transient: false });
  try {
    return JSON.parse(stdout.slice(start));
  } catch (err) {
    throw new AdapterError(`Could not parse ${tool} JSON output: ${err.message}`, { transient: false, cause: err });
  }
}

export class TrivyAdapter {
  type = AdapterType.TRIVY;

  constructor({ trivyBin = process.env.TRIVY_BIN || 'trivy', semgrepBin = process.env.SEMGREP_BIN || 'semgrep', gitBin = 'git', spawn = nodeSpawn } = {}) {
    this.trivyBin = trivyBin;
    this.semgrepBin = semgrepBin;
    this.gitBin = gitBin;
    this.spawn = spawn;
  }

  /** Build the trivy argv for a run (exported behaviour, unit tested). */
  buildTrivyArgs(targetUrl, config = {}) {
    const scanType = config.scanType ?? 'repo';
    if (!['repo', 'image'].includes(scanType)) {
      throw new AdapterError(`Unsupported scanType "${scanType}" (use repo or image)`, { code: ErrorCode.VALIDATION_ERROR });
    }
    const target = scanType === 'image' ? config.image : targetUrl;
    if (!target || (scanType === 'image' && !IMAGE_RE.test(target)) || String(target).startsWith('-')) {
      throw new AdapterError(scanType === 'image' ? 'config.image must be a valid image reference' : 'Invalid repository URL', {
        code: ErrorCode.VALIDATION_ERROR,
      });
    }
    const args = [scanType, '--format', 'json', '--quiet', '--scanners', scanType === 'image' ? 'vuln,secret,misconfig' : 'vuln,secret,misconfig'];
    if (Array.isArray(config.severities) && config.severities.length) {
      const allowed = config.severities.map((s) => String(s).toUpperCase()).filter((s) => /^(CRITICAL|HIGH|MEDIUM|LOW|UNKNOWN)$/.test(s));
      if (allowed.length) args.push('--severity', allowed.join(','));
    }
    args.push('--', target);
    return args;
  }

  async execute({ targetUrl, config = {}, signal, log = () => {} }) {
    const scanner = config.scanner ?? 'trivy';
    if (scanner === 'semgrep') return this.#semgrep({ targetUrl, config, signal, log });
    if (scanner !== 'trivy') throw new AdapterError(`Unknown scanner "${scanner}"`, { code: ErrorCode.VALIDATION_ERROR });

    const args = this.buildTrivyArgs(targetUrl, config);
    log('info', `Running: ${this.trivyBin} ${args.join(' ')}`);
    const { stdout } = await runCommand(this.trivyBin, args, { signal, spawn: this.spawn });
    const findings = normalizeTrivyReport(parseJson(stdout, 'trivy'));
    log('info', `Trivy reported ${findings.length} finding(s)`);
    return findings;
  }

  async #semgrep({ targetUrl, config, signal, log }) {
    if (String(targetUrl).startsWith('-')) throw new AdapterError('Invalid repository URL', { code: ErrorCode.VALIDATION_ERROR });
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'assurance-semgrep-'));
    try {
      log('info', `Cloning ${targetUrl} (depth 1)`);
      await runCommand(this.gitBin, ['clone', '--depth', '1', '--', targetUrl, dir], {
        signal,
        spawn: this.spawn,
        env: { GIT_TERMINAL_PROMPT: '0' },
      });
      const cfg = config.semgrepConfig ?? 'auto';
      if (!/^[\w./:@-]+$/.test(cfg) || cfg.startsWith('-')) throw new AdapterError('Invalid semgrepConfig', { code: ErrorCode.VALIDATION_ERROR });
      const args = ['scan', '--config', cfg, '--json', '--metrics', 'off', '--quiet', dir];
      log('info', `Running: ${this.semgrepBin} ${args.join(' ')}`);
      // semgrep exits 1 when findings exist
      const { stdout } = await runCommand(this.semgrepBin, args, { signal, spawn: this.spawn, okExitCodes: [0, 1] });
      const report = parseJson(stdout, 'semgrep');
      for (const r of report.results ?? []) if (r.path?.startsWith(dir)) r.path = path.relative(dir, r.path).replaceAll('\\', '/');
      const findings = normalizeSemgrepReport(report);
      log('info', `Semgrep reported ${findings.length} finding(s)`);
      return findings;
    } finally {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  }
}
