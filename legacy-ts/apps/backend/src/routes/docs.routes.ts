import { Router, Request, Response } from 'express';
import swaggerUi from 'swagger-ui-express';
import { openApiSpec } from '../openapi/spec.js';

export const docsRouter = Router();

docsRouter.get('/spec.json', (_req: Request, res: Response) => {
  res.setHeader('Content-Type', 'application/json');
  res.send(openApiSpec);
});

docsRouter.use('/', swaggerUi.serve, swaggerUi.setup(openApiSpec));
