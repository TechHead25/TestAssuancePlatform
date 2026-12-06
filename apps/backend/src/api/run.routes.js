import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import mongoose from 'mongoose';
import { AdapterType, ErrorCode, RunStatus, isTerminalStatus, validateCreateRun } from '@assurance/shared';
import { Project } from '../models/Project.model.js';
import { TestRun } from '../models/TestRun.model.js';
import { requireAuth, requireTester } from '../middleware/auth.middleware.js';
import { assertSafeUrl } from '../middleware/ssrf.middleware.js';
import { HttpError, asyncHandler, validateBody } from '../middleware/errors.js';
import { createLogger } from '../config/logger.js';
import { env } from '../config/env.js';

const log = createLogger('runs');

const MAX_RUN_TIMEOUT_MS = 20 * 60_000;
const clampMinutes = (v, def, max) => Math.min(Math.max(Number.parseInt(v, 10) || def, 1), max);

/**
 * Server-side guardrails for the tools that can harm a target: an active ZAP scan sends attack
 * payloads and a k6 load test generates heavy traffic, so both need an explicit ownership
 * confirmation. Also derives a sensible job timeout and caps any client-supplied one.
 */
function prepareRunConfig(adapterType, config) {
  const cfg = { ...config };
  const risky = (adapterType === AdapterType.ZAP && cfg.mode === 'full') || adapterType === AdapterType.K6;
  if (risky && cfg.confirmOwnership !== true) {
    throw HttpError.badRequest(
      adapterType === AdapterType.K6
        ? 'Load tests require confirming you own the target or have written permission (confirmOwnership: true).'
        : 'Active ZAP scans send attack traffic and require confirming you own the target or have written permission (confirmOwnership: true).',
      { confirmOwnership: 'required' },
    );
  }
  if (adapterType === AdapterType.ZAP) {
    const minutes = clampMinutes(cfg.spiderMinutes, 2, 5) + (cfg.mode === 'full' ? clampMinutes(cfg.activeMinutes, 5, 10) : 0) + 3;
    cfg.timeoutMs = minutes * 60_000;
  } else if (adapterType === AdapterType.K6) {
    cfg.timeoutMs = (Math.min(Math.max(Number.parseInt(cfg.durationSec, 10) || 30, 5), 120) + 120) * 1000;
  } else if (cfg.timeoutMs != null) {
    const t = Number(cfg.timeoutMs);
    if (Number.isFinite(t) && t > 0) cfg.timeoutMs = Math.min(t, MAX_RUN_TIMEOUT_MS);
    else delete cfg.timeoutMs;
  }
  return cfg;
}

async function loadRun(id) {
  if (!mongoose.isValidObjectId(id)) throw HttpError.notFound('Run not found');
  const run = await TestRun.findById(id).populate('projectId', 'name');
  if (!run) throw HttpError.notFound('Run not found');
  return run;
}

/** @param {{ producer: { enqueueRun: Function }, ai?: { enabled: boolean, model: string, suggest: Function } }} deps */
export function runRoutes({ producer, ai }) {
  const router = Router();
  router.use(requireAuth);

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const filter = {};
      if (req.query.projectId) {
        if (!mongoose.isValidObjectId(req.query.projectId)) return res.json({ runs: [] });
        filter.projectId = req.query.projectId;
      }
      if (req.query.status && Object.values(RunStatus).includes(req.query.status)) filter.status = req.query.status;
      const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 200);
      const runs = await TestRun.find(filter)
        .select('-findings -logs -timeline')
        .sort({ createdAt: -1 })
        .limit(limit)
        .populate('projectId', 'name');
      res.json({ runs: runs.map((r) => r.toSummary()) });
    }),
  );

  /**
   * Idempotent run creation. The client generates a UUID idempotencyKey per
   * submission; a unique index on (projectId, idempotencyKey) guarantees a retry
   * returns the existing run (HTTP 200) instead of enqueueing a duplicate job.
   */
  router.post(
    '/',
    requireTester,
    validateBody(validateCreateRun),
    asyncHandler(async (req, res) => {
      const { projectId, targetId, adapterType, idempotencyKey } = req.body;
      const config = prepareRunConfig(adapterType, req.body.config ?? {});

      if (!mongoose.isValidObjectId(projectId)) throw HttpError.notFound('Project not found');
      const existing = await TestRun.findOne({ projectId, idempotencyKey }).populate('projectId', 'name');
      if (existing) return replayExisting(existing, req.body, res);

      const project = await Project.findById(projectId);
      if (!project) throw HttpError.notFound('Project not found');
      const target = mongoose.isValidObjectId(targetId) ? project.targets.id(targetId) : null;
      if (!target) throw HttpError.badRequest('Target is not registered for this project', { targetId: 'unknown target' });

      // Execution-time SSRF check: DNS may have changed since the target was authorized.
      await assertSafeUrl(target.url);

      let run;
      try {
        run = await TestRun.create({
          projectId: project._id,
          targetId: target._id,
          targetUrl: target.url,
          adapterType,
          config,
          idempotencyKey,
          createdBy: req.user._id,
          status: RunStatus.QUEUED,
          timeline: [{ status: RunStatus.QUEUED, note: 'Run created', at: new Date() }],
          logs: [{ level: 'info', message: `Run queued by ${req.user.email}`, at: new Date() }],
        });
      } catch (err) {
        if (err?.code === 11000) {
          // Lost a race with a concurrent identical request.
          const winner = await TestRun.findOne({ projectId, idempotencyKey }).populate('projectId', 'name');
          return replayExisting(winner, req.body, res);
        }
        throw err;
      }

      try {
        await producer.enqueueRun(run, 1);
      } catch (err) {
        log.error('Failed to enqueue run', { runId: String(run._id), message: err.message });
        await TestRun.updateOne(
          { _id: run._id, status: RunStatus.QUEUED },
          {
            $set: { status: RunStatus.FAILED, finishedAt: new Date(), error: { code: 'QUEUE_UNAVAILABLE', message: 'Job queue is unavailable' } },
            $push: { timeline: { status: RunStatus.FAILED, note: 'Queue unavailable', at: new Date() } },
          },
        );
        throw new HttpError(503, 'QUEUE_UNAVAILABLE', 'Job queue is unavailable, please retry');
      }

      res.status(201).json({ run: run.toDetail(project.name), created: true });
    }),
  );

  async function replayExisting(existing, body, res) {
    if (String(existing.targetId) !== String(body.targetId) || existing.adapterType !== body.adapterType) {
      throw HttpError.conflict('idempotencyKey was already used for a different request', ErrorCode.CONFLICT);
    }
    // Heal a crash between insert and enqueue: same deterministic jobId → no duplicate.
    if (existing.status === RunStatus.QUEUED) {
      await producer.enqueueRun(existing, existing.attemptCount + 1).catch(() => {});
    }
    return res.status(200).json({ run: existing.toDetail(), created: false });
  }

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      res.json({ run: (await loadRun(req.params.id)).toDetail() });
    }),
  );

  router.post(
    '/:id/cancel',
    requireTester,
    asyncHandler(async (req, res) => {
      const run = await loadRun(req.params.id);
      if (isTerminalStatus(run.status)) {
        throw HttpError.conflict(`Run is already ${run.status}`, ErrorCode.INVALID_STATE);
      }
      const now = new Date();
      // Queued runs are cancelled immediately; the worker will skip the job.
      const queued = await TestRun.updateOne(
        { _id: run._id, status: RunStatus.QUEUED },
        {
          $set: { status: RunStatus.CANCELLED, cancelRequested: true, finishedAt: now, attemptToken: null, error: { code: ErrorCode.CANCELLED, message: 'Cancelled before execution' } },
          $push: {
            timeline: { status: RunStatus.CANCELLED, note: `Cancelled by ${req.user.email}`, at: now },
            logs: { level: 'warn', message: `Cancelled by ${req.user.email} while queued`, at: now },
          },
        },
      );
      if (queued.modifiedCount === 0) {
        // Running: cooperative cancellation — the worker polls cancelRequested every 2s.
        await TestRun.updateOne(
          { _id: run._id, status: RunStatus.RUNNING },
          {
            $set: { cancelRequested: true },
            $push: { logs: { level: 'warn', message: `Cancellation requested by ${req.user.email}`, at: now } },
          },
        );
      }
      res.json({ run: (await loadRun(req.params.id)).toDetail() });
    }),
  );

  // Each AI call costs money, so limit how often one user can ask for a fresh suggestion.
  const aiLimiter = rateLimit({
    windowMs: 60 * 60_000,
    limit: env.isTest ? 10_000 : env.aiRateLimitMax,
    keyGenerator: (req) => String(req.user._id),
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) =>
      res.status(429).json({ error: { code: ErrorCode.RATE_LIMITED, message: `AI suggestion limit reached (${env.aiRateLimitMax} per hour). Try again later.` } }),
  });

  router.post(
    '/:id/findings/:findingId/suggest-fix',
    requireTester,
    asyncHandler(async (req, res, next) => {
      if (!ai?.enabled) throw new HttpError(503, 'AI_DISABLED', 'AI suggestions are not configured on this server (set GEMINI_API_KEY or ANTHROPIC_API_KEY).');
      const run = await loadRun(req.params.id);
      const finding = run.findings.find((f) => f.id === req.params.findingId);
      if (!finding) throw HttpError.notFound('Finding not found');
      const fresh = req.query.refresh === 'true';
      if (finding.aiSuggestion?.text && !fresh) {
        return res.json({ suggestion: { ...finding.aiSuggestion.toObject?.() ?? finding.aiSuggestion, cached: true } });
      }
      // Only fresh calls count against the per-user limit.
      aiLimiter(req, res, async (err) => {
        if (err) return next(err);
        try {
          const text = await ai.suggest(finding.toObject ? finding.toObject() : finding, run);
          const suggestion = { text, model: ai.model, createdAt: new Date() };
          await TestRun.updateOne({ _id: run._id, 'findings.id': finding.id }, { $set: { 'findings.$.aiSuggestion': suggestion } });
          log.info('AI suggestion generated', { runId: String(run._id), findingId: finding.id, user: req.user.email });
          res.json({ suggestion: { ...suggestion, cached: false } });
        } catch (e) {
          next(e);
        }
      });
    }),
  );

  return router;
}
