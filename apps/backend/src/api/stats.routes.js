import { Router } from 'express';
import { RunStatus, SEVERITY_ORDER, emptySeverityCounts } from '@assurance/shared';
import { Project } from '../models/Project.model.js';
import { TestRun } from '../models/TestRun.model.js';
import { requireAuth } from '../middleware/auth.middleware.js';
import { asyncHandler } from '../middleware/errors.js';

export function statsRoutes() {
  const router = Router();
  router.use(requireAuth);

  router.get(
    '/',
    asyncHandler(async (_req, res) => {
      const [projects, byStatus, sev, recent] = await Promise.all([
        Project.countDocuments(),
        TestRun.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
        TestRun.aggregate([
          { $unwind: '$findings' },
          { $group: { _id: '$findings.severity', n: { $sum: 1 } } },
        ]),
        TestRun.find().select('-findings -logs -timeline').sort({ createdAt: -1 }).limit(10).populate('projectId', 'name'),
      ]);
      const runsByStatus = Object.fromEntries(Object.values(RunStatus).map((s) => [s, 0]));
      for (const r of byStatus) runsByStatus[r._id] = r.n;
      const findingsBySeverity = emptySeverityCounts();
      for (const s of sev) {
        if (SEVERITY_ORDER.includes(s._id)) {
          findingsBySeverity[s._id] = s.n;
          findingsBySeverity.total += s.n;
        }
      }
      res.json({
        projects,
        totalRuns: Object.values(runsByStatus).reduce((a, b) => a + b, 0),
        runsByStatus,
        findingsBySeverity,
        recentRuns: recent.map((r) => r.toSummary()),
      });
    }),
  );

  return router;
}
