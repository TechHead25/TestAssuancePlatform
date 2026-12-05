import { Router } from 'express';
import mongoose from 'mongoose';
import { ErrorCode, RunStatus, isTerminalStatus, validateCreateRun } from '@assurance/shared';
import { Project } from '../models/Project.model.js';
import { TestRun } from '../models/TestRun.model.js';
import { requireAuth, requireTester } from '../middleware/auth.middleware.js';
import { assertSafeUrl } from '../middleware/ssrf.middleware.js';
import { HttpError, asyncHandler, validateBody } from '../middleware/errors.js';
import { createLogger } from '../config/logger.js';

const log = createLogger('runs');

async function loadRun(id) {
  if (!mongoose.isValidObjectId(id)) throw HttpError.notFound('Run not found');
  const run = await TestRun.findById(id).populate('projectId', 'name');
  if (!run) throw HttpError.notFound('Run not found');
  return run;
}

/** @param {{ producer: { enqueueRun: Function } }} deps */
export function runRoutes({ producer }) {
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
      const { projectId, targetId, adapterType, config = {}, idempotencyKey } = req.body;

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

  return router;
}
