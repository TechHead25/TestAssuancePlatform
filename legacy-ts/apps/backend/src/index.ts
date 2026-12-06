import { createApp } from './app.js';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import { connectMongo, disconnectMongo } from './db/mongo.js';
import { getRedisClient, disconnectRedis } from './db/redis.js';
import { startOrchestrationWorker, stopOrchestrationWorker } from './workers/orchestration.worker.js';
import { closeOrchestrationQueue } from './services/orchestration.service.js';

async function bootstrap() {
  try {
    logger.info('Initializing Application Assurance Backend Service...');

    // 1. Establish persistent database connections
    await connectMongo();
    getRedisClient(); // Initiates Redis connection

    // 2. Start BullMQ background orchestration worker
    startOrchestrationWorker();

    // 3. Create Express application
    const app = createApp();

    // 4. Start HTTP server
    const server = app.listen(env.PORT, () => {
      logger.info(
        {
          port: env.PORT,
          env: env.NODE_ENV,
          apiPrefix: env.API_PREFIX,
          docsUrl: `http://localhost:${env.PORT}/api/docs`,
        },
        `Backend server listening on port ${env.PORT}`
      );
    });

    // 5. Graceful shutdown handler
    const handleShutdown = async (signal: string) => {
      logger.info({ signal }, 'Received termination signal. Starting graceful shutdown...');
      server.close(async () => {
        logger.info('HTTP server closed.');
        try {
          await stopOrchestrationWorker();
          await closeOrchestrationQueue();
          await disconnectMongo();
          await disconnectRedis();
          logger.info('All database connections and workers closed cleanly. Exiting.');
          process.exit(0);
        } catch (err) {
          logger.error({ err }, 'Error during shutdown');
          process.exit(1);
        }
      });

      // Force shutdown after 10s if graceful fails
      setTimeout(() => {
        logger.error('Graceful shutdown timeout exceeded. Forcing exit.');
        process.exit(1);
      }, 10000).unref();
    };

    process.on('SIGTERM', () => handleShutdown('SIGTERM'));
    process.on('SIGINT', () => handleShutdown('SIGINT'));
  } catch (err) {
    logger.fatal({ err }, 'Failed to bootstrap backend service');
    process.exit(1);
  }
}

bootstrap();
