import { Router } from 'express';
import mongoose from 'mongoose';
import { RunStatus, validateAddTarget, validateCreateProject } from '@assurance/shared';
import { Project } from '../models/Project.model.js';
import { TestRun } from '../models/TestRun.model.js';
import { requireAdmin, requireAuth } from '../middleware/auth.middleware.js';
import { ssrfGuard } from '../middleware/ssrf.middleware.js';
import { HttpError, asyncHandler, validateBody } from '../middleware/errors.js';

async function loadProject(id) {
  if (!mongoose.isValidObjectId(id)) throw HttpError.notFound('Project not found');
  const project = await Project.findById(id);
  if (!project) throw HttpError.notFound('Project not found');
  return project;
}

export function projectRoutes() {
  const router = Router();
  router.use(requireAuth);

  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const projects = await Project.find().sort({ createdAt: -1 });
      res.json({ projects: projects.map((p) => p.toPublic()) });
    }),
  );

  router.post(
    '/',
    requireAdmin,
    validateBody(validateCreateProject),
    ssrfGuard('targets'),
    asyncHandler(async (req, res) => {
      const targets = (req.body.targets ?? []).map((t, i) => ({
        url: req.ssrf[i].url,
        label: typeof t === 'object' ? (t.label ?? '') : '',
        resolvedAddresses: req.ssrf[i].addresses,
        addedBy: req.user._id,
      }));
      const project = await Project.create({
        name: req.body.name.trim(),
        description: req.body.description?.trim() ?? '',
        targets,
        createdBy: req.user._id,
      });
      res.status(201).json({ project: project.toPublic() });
    }),
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      res.json({ project: (await loadProject(req.params.id)).toPublic() });
    }),
  );

  router.delete(
    '/:id',
    requireAdmin,
    asyncHandler(async (req, res) => {
      const project = await loadProject(req.params.id);
      // Request cancellation of anything still in flight, then remove history.
      await TestRun.updateMany(
        { projectId: project._id, status: { $in: [RunStatus.QUEUED, RunStatus.RUNNING] } },
        { $set: { cancelRequested: true } },
      );
      await TestRun.deleteMany({ projectId: project._id, status: { $nin: [RunStatus.RUNNING] } });
      await project.deleteOne();
      res.status(204).end();
    }),
  );

  router.post(
    '/:id/targets',
    requireAdmin,
    validateBody(validateAddTarget),
    ssrfGuard('url'),
    asyncHandler(async (req, res) => {
      const project = await loadProject(req.params.id);
      const { url, addresses } = req.ssrf[0];
      if (project.targets.some((t) => t.url === url)) throw HttpError.conflict('Target already registered');
      project.targets.push({ url, label: req.body.label ?? '', resolvedAddresses: addresses, addedBy: req.user._id });
      await project.save();
      res.status(201).json({ project: project.toPublic() });
    }),
  );

  router.delete(
    '/:id/targets/:targetId',
    requireAdmin,
    asyncHandler(async (req, res) => {
      const project = await loadProject(req.params.id);
      const target = project.targets.id(req.params.targetId);
      if (!target) throw HttpError.notFound('Target not found');
      target.deleteOne();
      await project.save();
      res.json({ project: project.toPublic() });
    }),
  );

  return router;
}
