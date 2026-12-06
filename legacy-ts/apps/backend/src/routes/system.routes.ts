import { Router, Request, Response } from 'express';
import { getLiveness, getReadiness } from '../services/health.service.js';

export const systemRouter = Router();

systemRouter.get('/health', (_req: Request, res: Response) => {
  const liveness = getLiveness();
  res.status(200).json(liveness);
});

systemRouter.get('/readiness', async (req: Request, res: Response) => {
  const readiness = await getReadiness();
  const statusCode = readiness.status === 'ready' ? 200 : 503;
  res.status(statusCode).json({
    ...readiness,
    requestId: req.id,
  });
});
