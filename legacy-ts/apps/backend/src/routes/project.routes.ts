import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import { validateBody } from '../middlewares/validate.middleware.js';
import { PERMISSIONS } from '@assurance/config';
import {
  createProjectSchema,
  updateProjectSchema,
  createTestRunSchema,
} from '@assurance/shared';
import { ProjectService } from '../services/project.service.js';
import { OrchestrationService } from '../services/orchestration.service.js';

export const projectRouter = Router();

// All project endpoints require valid authentication
projectRouter.use(requireAuth);

/**
 * POST /api/v1/projects - Create a new project within caller's organization
 */
projectRouter.post(
  '/',
  requirePermission(PERMISSIONS.PROJECT_WRITE),
  validateBody(createProjectSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const project = await ProjectService.createProject(
        req.user!.orgId,
        req.user!.id,
        req.body
      );

      res.status(201).json({
        success: true,
        data: project,
        timestamp: new Date().toISOString(),
        requestId: req.id,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/projects - List projects in caller's organization
 */
projectRouter.get(
  '/',
  requirePermission(PERMISSIONS.PROJECT_READ),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const includeArchived = req.query.includeArchived === 'true';
      const projects = await ProjectService.listProjects(req.user!.orgId, {
        includeArchived,
      });

      res.status(200).json({
        success: true,
        data: projects,
        timestamp: new Date().toISOString(),
        requestId: req.id,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/projects/:id - Retrieve project by ID within caller's organization
 */
projectRouter.get(
  '/:id',
  requirePermission(PERMISSIONS.PROJECT_READ),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const project = await ProjectService.getProjectById(
        req.user!.orgId,
        req.params.id as string
      );

      res.status(200).json({
        success: true,
        data: project,
        timestamp: new Date().toISOString(),
        requestId: req.id,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * PATCH /api/v1/projects/:id - Update project configuration
 */
projectRouter.patch(
  '/:id',
  requirePermission(PERMISSIONS.PROJECT_WRITE),
  validateBody(updateProjectSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const project = await ProjectService.updateProject(
        req.user!.orgId,
        req.user!.id,
        req.params.id as string,
        req.body
      );

      res.status(200).json({
        success: true,
        data: project,
        timestamp: new Date().toISOString(),
        requestId: req.id,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * DELETE /api/v1/projects/:id - Archive project
 */
projectRouter.delete(
  '/:id',
  requirePermission(PERMISSIONS.PROJECT_DELETE),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const project = await ProjectService.archiveProject(
        req.user!.orgId,
        req.user!.id,
        req.params.id as string
      );

      res.status(200).json({
        success: true,
        data: project,
        timestamp: new Date().toISOString(),
        requestId: req.id,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * POST /api/v1/projects/:id/runs - Trigger an asynchronous test run for the project
 */
projectRouter.post(
  '/:id/runs',
  requirePermission(PERMISSIONS.SCAN_TRIGGER),
  validateBody(createTestRunSchema),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const run = await OrchestrationService.triggerTestRun(
        req.user!.orgId,
        req.user!.id,
        req.params.id as string,
        req.body
      );

      res.status(202).json({
        success: true,
        data: run,
        timestamp: new Date().toISOString(),
        requestId: req.id,
      });
    } catch (err) {
      next(err);
    }
  }
);
