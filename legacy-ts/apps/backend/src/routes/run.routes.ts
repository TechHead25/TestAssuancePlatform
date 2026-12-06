import { Router, Request, Response, NextFunction } from 'express';
import { requireAuth } from '../middlewares/auth.middleware.js';
import { requirePermission } from '../middlewares/rbac.middleware.js';
import { PERMISSIONS } from '@assurance/config';
import { OrchestrationService } from '../services/orchestration.service.js';

export const runRouter = Router();

// All run endpoints require valid authentication
runRouter.use(requireAuth);

/**
 * GET /api/v1/runs - List test runs for caller's organization
 */
runRouter.get(
  '/',
  requirePermission(PERMISSIONS.PROJECT_READ),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const projectId = req.query.projectId as string | undefined;
      const status = req.query.status as string | undefined;
      const limit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined;
      const skip = req.query.skip ? parseInt(req.query.skip as string, 10) : undefined;

      const runs = await OrchestrationService.listTestRuns(req.user!.orgId, {
        projectId,
        status,
        limit,
        skip,
      });

      res.status(200).json({
        success: true,
        data: runs,
        timestamp: new Date().toISOString(),
        requestId: req.id,
      });
    } catch (err) {
      next(err);
    }
  }
);

/**
 * GET /api/v1/runs/:id - Get test run by ID
 */
runRouter.get(
  '/:id',
  requirePermission(PERMISSIONS.PROJECT_READ),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const run = await OrchestrationService.getTestRunById(
        req.user!.orgId,
        req.params.id as string
      );

      res.status(200).json({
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

/**
 * POST /api/v1/runs/:id/cancel - Cooperatively cancel an in-progress or queued test run
 */
runRouter.post(
  '/:id/cancel',
  requirePermission(PERMISSIONS.SCAN_CANCEL),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const reason = req.body?.reason || 'User initiated cancellation';
      const run = await OrchestrationService.cancelTestRun(
        req.user!.orgId,
        req.user!.id,
        req.params.id as string,
        reason
      );

      res.status(200).json({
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

/**
 * POST /api/v1/runs/stale-check - Trigger check for stale worker jobs
 */
runRouter.post(
  '/stale-check',
  requirePermission(PERMISSIONS.SCAN_CANCEL),
  async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const threshold = req.body?.thresholdMs || 30000;
      const recoveredCount = await OrchestrationService.checkStaleRuns(threshold);

      res.status(200).json({
        success: true,
        data: { recoveredCount },
        timestamp: new Date().toISOString(),
        requestId: req.id,
      });
    } catch (err) {
      next(err);
    }
  }
);
