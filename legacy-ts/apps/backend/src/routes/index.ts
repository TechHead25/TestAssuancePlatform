import { Router } from 'express';
import { systemRouter } from './system.routes.js';
import { authRouter } from './auth.routes.js';
import { projectRouter } from './project.routes.js';
import { runRouter } from './run.routes.js';

export const apiV1Router = Router();

apiV1Router.use('/system', systemRouter);
apiV1Router.use('/auth', authRouter);
apiV1Router.use('/projects', projectRouter);
apiV1Router.use('/runs', runRouter);
