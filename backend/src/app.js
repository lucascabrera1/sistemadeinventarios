import cors from 'cors';
import express from 'express';
import morgan from 'morgan';
import { env } from './config/env.js';
import { authenticateOptional } from './middlewares/auth.js';
import { parseCookies } from './middlewares/cookies.js';
import { requireCsrf } from './middlewares/csrf.js';
import { errorHandler } from './middlewares/errorHandler.js';
import { notFound } from './middlewares/notFound.js';
import healthRoutes from './routes/health.routes.js';
import routes from './routes/index.js';
import { noStore } from './routes/users.routes.js';

const createApp = ({ extraApiRoutes = null } = {}) => {
  const app = express();

  app.disable('x-powered-by');
  app.use('/api/users', noStore);

  app.use(
    cors({
      origin: env.corsOrigin,
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'X-CSRF-Token'],
    }),
  );

  app.use(parseCookies);
  app.use(express.json({ limit: '1mb' }));

  if (env.nodeEnv !== 'test') {
    app.use(morgan(env.nodeEnv === 'production' ? 'combined' : 'dev'));
  }

  const apiRouter = express.Router();

  if (extraApiRoutes) {
    apiRouter.use(extraApiRoutes);
  }

  apiRouter.use(routes);

  app.use('/api/health', healthRoutes);
  app.use('/api', authenticateOptional, requireCsrf, apiRouter);

  app.use(notFound);
  app.use(errorHandler);

  return app;
};

const app = createApp();

export { createApp };
export default app;
