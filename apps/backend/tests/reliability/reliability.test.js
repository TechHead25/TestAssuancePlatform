/**
 * [ALOK] Reliability proof suite:
 *   (1) transient failure retry with exponential backoff
 *   (2) mid-run cooperative cancellation
 *   (3) worker crash recovery where a stale worker's late write is rejected by the fencing token
 */
import mongoose from 'mongoose';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  AdapterError,
  AdapterType,
  DEFAULT_JOB_OPTIONS,
  ErrorCode,
  Reliability,
  RunStatus,
  createAbortError,
  createNormalizedFinding,
} from '@assurance/shared';
import { TestRun } from '../../src/models/TestRun.model.js';
import { createProcessor } from '../../src/worker/consumer.js';
import { claimRun, completeRun, FencingError } from '../../src/worker/stateMachine.js';
import { sweepStaleRuns } from '../../src/worker/staleSweeper.js';
import { clearMongo, startMongo, stopMongo } from '../helpers/mongo.js';

beforeAll(startMongo);
afterAll(stopMongo);
afterEach(clearMongo);

const FAST = { heartbeatMs: 50, cancelPollMs: 50 };
const finding = (title) => createNormalizedFinding({ toolName: 'fake', title, severity: 'HIGH' });

async function newRun(overrides = {}) {
  return TestRun.create({
    projectId: new mongoose.Types.ObjectId(),
    targetId: new mongoose.Types.ObjectId(),
    targetUrl: 'https://example.com',
    adapterType: AdapterType.PLAYWRIGHT,
    idempotencyKey: crypto.randomUUID(),
    createdBy: new mongoose.Types.ObjectId(),
    ...overrides,
  });
}

const fakeJob = (run, attemptsMade = 0) => ({
  id: `run-${run._id}-a1`,
  data: { runId: String(run._id) },
  attemptsMade,
  opts: { attempts: DEFAULT_JOB_OPTIONS.attempts },
});

const adapterFrom = (execute) => () => ({ type: 'FAKE', execute });

function deferred() {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

describe('(1) transient failure retry', () => {
  it('configures BullMQ exponential backoff of 2s, 4s, 8s', () => {
    expect(DEFAULT_JOB_OPTIONS.backoff).toEqual({ type: 'exponential', delay: 2000 });
    expect(DEFAULT_JOB_OPTIONS.attempts).toBe(4);
    // BullMQ exponential formula: delay * 2^(attemptsMade - 1)
    const delays = [1, 2, 3].map((n) => DEFAULT_JOB_OPTIONS.backoff.delay * 2 ** (n - 1));
    expect(delays).toEqual([2000, 4000, 8000]);
  });

  it('requeues on a transient error and succeeds on the retry', async () => {
    const run = await newRun();
    let calls = 0;
    const processJob = createProcessor({
      intervals: FAST,
      getAdapter: adapterFrom(async () => {
        calls += 1;
        if (calls === 1) throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
        return [finding('ok')];
      }),
    });

    await expect(processJob(fakeJob(run, 0))).rejects.toThrow(/Transient/);
    let doc = await TestRun.findById(run._id);
    expect(doc.status).toBe(RunStatus.QUEUED);
    expect(doc.attemptToken).toBeNull();

    // BullMQ would now wait 2s and redeliver the same job.
    const result = await processJob(fakeJob(run, 1));
    expect(result.status).toBe(RunStatus.SUCCEEDED);
    doc = await TestRun.findById(run._id);
    expect(doc.status).toBe(RunStatus.SUCCEEDED);
    expect(doc.attemptCount).toBe(2);
    expect(doc.findings).toHaveLength(1);
    expect(doc.timeline.map((t) => t.status)).toEqual([RunStatus.RUNNING, RunStatus.QUEUED, RunStatus.RUNNING, RunStatus.SUCCEEDED]);
  });

  it('fails immediately on a permanent error (no retry)', async () => {
    const run = await newRun();
    const processJob = createProcessor({
      intervals: FAST,
      getAdapter: adapterFrom(async () => {
        throw new AdapterError('trivy binary not found', { code: ErrorCode.TOOL_NOT_INSTALLED, transient: false });
      }),
    });
    const result = await processJob(fakeJob(run, 0));
    expect(result.status).toBe(RunStatus.FAILED);
    const doc = await TestRun.findById(run._id);
    expect(doc.status).toBe(RunStatus.FAILED);
    expect(doc.error.code).toBe(ErrorCode.TOOL_NOT_INSTALLED);
    expect(doc.attemptCount).toBe(1);
  });

  it('marks the run FAILED when retries are exhausted', async () => {
    const run = await newRun();
    const processJob = createProcessor({
      intervals: FAST,
      getAdapter: adapterFrom(async () => {
        throw new AdapterError('upstream 503', { transient: true });
      }),
    });
    const result = await processJob(fakeJob(run, DEFAULT_JOB_OPTIONS.attempts - 1));
    expect(result.code).toBe(ErrorCode.RETRIES_EXHAUSTED);
    expect((await TestRun.findById(run._id)).status).toBe(RunStatus.FAILED);
  });

  it('fails permanently when the execution-time SSRF check rejects the target', async () => {
    const run = await newRun();
    const execute = vi.fn();
    const processJob = createProcessor({
      intervals: FAST,
      getAdapter: adapterFrom(execute),
      guardUrl: async () => {
        throw Object.assign(new Error('resolves to 127.0.0.1'), { code: ErrorCode.SSRF_BLOCKED });
      },
    });
    await processJob(fakeJob(run));
    expect(execute).not.toHaveBeenCalled();
    expect((await TestRun.findById(run._id)).error.code).toBe(ErrorCode.SSRF_BLOCKED);
  });
});

describe('(2) mid-run cancellation', () => {
  it('aborts the adapter via AbortController when cancelRequested is set', async () => {
    const run = await newRun();
    const started = deferred();
    let sawAbort = false;
    const processJob = createProcessor({
      intervals: FAST,
      getAdapter: adapterFrom(
        ({ signal }) =>
          new Promise((_resolve, reject) => {
            started.resolve();
            signal.addEventListener('abort', () => {
              sawAbort = true;
              reject(createAbortError());
            });
          }),
      ),
    });

    const pending = processJob(fakeJob(run));
    await started.promise;
    expect((await TestRun.findById(run._id)).status).toBe(RunStatus.RUNNING);
    await TestRun.updateOne({ _id: run._id }, { cancelRequested: true }); // what POST /runs/:id/cancel does

    const result = await pending;
    expect(result.status).toBe(RunStatus.CANCELLED);
    expect(sawAbort).toBe(true);
    const doc = await TestRun.findById(run._id);
    expect(doc.status).toBe(RunStatus.CANCELLED);
    expect(doc.attemptToken).toBeNull();
  });

  it('skips a job whose run was cancelled while queued', async () => {
    const run = await newRun({ status: RunStatus.CANCELLED, cancelRequested: true });
    const execute = vi.fn();
    const result = await createProcessor({ getAdapter: adapterFrom(execute) })(fakeJob(run));
    expect(result.skipped).toBe(true);
    expect(execute).not.toHaveBeenCalled();
  });

  it('terminates adapters that ignore the signal on timeout', async () => {
    const run = await newRun({ config: { timeoutMs: 100 } });
    const processJob = createProcessor({ intervals: FAST, getAdapter: adapterFrom(() => new Promise(() => {})) });
    const result = await processJob(fakeJob(run));
    expect(result.code).toBe(ErrorCode.TIMEOUT);
    expect((await TestRun.findById(run._id)).status).toBe(RunStatus.FAILED);
  });
});

describe('(3) crash recovery & fencing tokens', () => {
  it("rejects a stale worker's late write after the sweeper re-assigns the run", async () => {
    const run = await newRun();
    const gateA = deferred();
    const startedA = deferred();
    const enqueue = vi.fn();

    // Worker A claims the run and then "freezes" (no heartbeats, adapter blocked).
    const workerA = createProcessor({
      workerId: 'worker-A',
      intervals: { heartbeatMs: 60_000, cancelPollMs: 60_000 },
      getAdapter: adapterFrom(async () => {
        startedA.resolve();
        await gateA.promise;
        return [finding('stale result from A')];
      }),
    });
    const pendingA = workerA(fakeJob(run));
    await startedA.promise;
    const tokenA = (await TestRun.findById(run._id)).attemptToken;

    // Time passes: heartbeat is now older than 30s.
    await TestRun.updateOne({ _id: run._id }, { heartbeatAt: new Date(Date.now() - Reliability.STALE_AFTER_MS - 1000) });
    const swept = await sweepStaleRuns({ enqueue });
    expect(swept.requeued).toEqual([String(run._id)]);
    expect(enqueue).toHaveBeenCalledWith(expect.objectContaining({ _id: run._id }), 2);

    // Worker B processes the re-enqueued job and succeeds.
    const workerB = createProcessor({
      workerId: 'worker-B',
      intervals: FAST,
      getAdapter: adapterFrom(async () => [finding('fresh result from B')]),
    });
    expect((await workerB(fakeJob(run))).status).toBe(RunStatus.SUCCEEDED);

    // Worker A wakes up and tries to write its result — the fencing token rejects it.
    gateA.resolve();
    expect(await pendingA).toEqual({ fenced: true });
    await expect(completeRun(run._id, tokenA, [finding('direct late write')])).rejects.toBeInstanceOf(FencingError);

    const doc = await TestRun.findById(run._id);
    expect(doc.status).toBe(RunStatus.SUCCEEDED);
    expect(doc.attemptCount).toBe(2);
    expect(doc.workerId).toBe('worker-B');
    expect(doc.findings.map((f) => f.title)).toEqual(['fresh result from B']);
  });

  it('a live worker detects lease loss via heartbeat and aborts', async () => {
    const run = await newRun();
    const started = deferred();
    let aborted = false;
    const processJob = createProcessor({
      intervals: FAST,
      getAdapter: adapterFrom(
        ({ signal }) =>
          new Promise((_r, reject) => {
            started.resolve();
            signal.addEventListener('abort', () => {
              aborted = true;
              reject(createAbortError());
            });
          }),
      ),
    });
    const pending = processJob(fakeJob(run));
    await started.promise;
    // Another party revokes the token (sweeper on another node).
    await TestRun.updateOne({ _id: run._id }, { attemptToken: 'someone-else', status: RunStatus.RUNNING });
    expect(await pending).toEqual({ fenced: true });
    expect(aborted).toBe(true);
  });

  it('only one of several concurrent sweepers recovers a stale run', async () => {
    const run = await newRun();
    await claimRun(run._id, { workerId: 'dead' });
    await TestRun.updateOne({ _id: run._id }, { heartbeatAt: new Date(0) });
    const enqueue = vi.fn();
    const results = await Promise.all([sweepStaleRuns({ enqueue }), sweepStaleRuns({ enqueue }), sweepStaleRuns({ enqueue })]);
    expect(results.flatMap((r) => r.requeued)).toHaveLength(1);
    expect(enqueue).toHaveBeenCalledTimes(1);
  });

  it(`fails a run after ${Reliability.MAX_STALE_ATTEMPTS} lost attempts`, async () => {
    const run = await newRun();
    const enqueue = vi.fn();
    for (let i = 0; i < Reliability.MAX_STALE_ATTEMPTS; i += 1) {
      expect(await claimRun(run._id, { workerId: `w${i}` })).not.toBeNull();
      await TestRun.updateOne({ _id: run._id }, { heartbeatAt: new Date(0) });
      await sweepStaleRuns({ enqueue });
    }
    const doc = await TestRun.findById(run._id);
    expect(doc.status).toBe(RunStatus.FAILED);
    expect(doc.error.code).toBe(ErrorCode.STALE_MAX_ATTEMPTS);
    expect(enqueue).toHaveBeenCalledTimes(Reliability.MAX_STALE_ATTEMPTS - 1);
  });

  it('two workers racing to claim the same run: exactly one wins', async () => {
    const run = await newRun();
    const claims = await Promise.all([claimRun(run._id, { workerId: 'a' }), claimRun(run._id, { workerId: 'b' })]);
    expect(claims.filter(Boolean)).toHaveLength(1);
  });
});
