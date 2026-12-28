import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import compression from 'compression';
import { env } from './config/env.js';
import { connectDatabase, disconnectDatabase } from './config/db.js';
import { initClerkMiddleware } from './middleware/auth.js';
import { apiLimiter } from './middleware/rateLimiter.js';
import { errorHandler, notFoundHandler } from './middleware/errorHandler.js';
import { initEventBus, closeEventBus } from './services/eventBus.js';
import { initReconstructionQueue, closeReconstructionQueue } from './queues/reconstructionQueue.js';
import apiRoutes from './routes/index.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    })
  );
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin) return cb(null, true);
        if (env.corsOrigins.includes(origin) || env.corsOrigins.includes('*')) return cb(null, true);
        return cb(null, false);
      },
      credentials: true,
      exposedHeaders: ['Content-Disposition'],
    })
  );
  app.use(
    compression({
      filter: (req, res) => {
        // Never buffer SSE streams
        if (req.path.endsWith('/events')) return false;
        return compression.filter(req, res);
      },
    })
  );
  app.use(express.json({ limit: '5mb' }));
  app.use(express.urlencoded({ extended: true, limit: '5mb' }));
  app.use(morgan(env.isProd ? 'combined' : 'dev'));
  app.use(initClerkMiddleware);
  app.use('/api', apiLimiter, apiRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

async function bootstrap() {
  await connectDatabase();
  await initEventBus();
  await initReconstructionQueue();

  const app = createApp();
  const server = app.listen(env.port, () => {
    console.log(`[archiverse-backend] Listening on http://localhost:${env.port}`);
    console.log(
      `[archiverse-backend] Auth: ${env.isClerkConfigured ? 'Clerk' : env.devAuthAllowed ? 'Local Dev Mode' : 'UNCONFIGURED'} | ` +
      `Storage: ${env.isCloudinaryConfigured ? 'Cloudinary' : 'Local Dev Fallback'} | ` +
      `AI Engine: ${env.aiEngineUrl}`
    );
  });

  const shutdown = async () => {
    console.log('[archiverse-backend] Shutting down gracefully...');
    server.close();
    await closeReconstructionQueue();
    await closeEventBus();
    await disconnectDatabase();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

// Only start server when executed directly (allows importing createApp in tests)
if (process.argv[1] && process.argv[1].endsWith('server.js')) {
  bootstrap();
}
