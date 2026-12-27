import express from 'express';
import { env } from './config/env.js';
import { createCorsMiddleware } from './middleware/cors.middleware.js';
import { authRoutes } from './modules/auth/auth.routes.js';
import { errorMiddleware } from './middleware/error.middleware.js';
import { matchRoutes } from './modules/matches/matches.routes.js';

export const app = express();
app.use(createCorsMiddleware(env.CORS_ORIGIN));
app.use(express.json({ limit: '16kb' }));
app.get('/api/health', (_request, response) => response.json({ status: 'ok' }));
app.use('/api/auth', authRoutes);
app.use('/api/matches', matchRoutes);
app.use((request, _response, next) => {
  const error = new Error(`Route not found: ${request.method} ${request.path}`);
  error.status = 404;
  next(error);
});
app.use(errorMiddleware);
