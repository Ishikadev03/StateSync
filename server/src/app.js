import express from 'express';
import cors from 'cors';
import authRoutes from './routes/auth.js';
import docsRoutes from './routes/docs.js';
import stateRoutes from './routes/state.js';

export function createApp() {
  const app = express();
  const CLIENT_URL = (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/+$/, '');

  // Collapse accidental leading double slashes (//api/... -> /api/...)
  app.use((req, _res, next) => {
    req.url = req.url.replace(/^\/{2,}/, '/');
    next();
  });

  app.use(
    cors({
      origin: [CLIENT_URL, 'http://localhost:5173', 'http://127.0.0.1:5173'],
      credentials: true,
    })
  );
  app.use(express.json({ limit: '2mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/docs', docsRoutes);
  app.use('/api/state', stateRoutes);

  app.use((err, _req, res, _next) => {
    console.error('Unhandled error:', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return app;
}
