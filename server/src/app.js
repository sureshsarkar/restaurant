import { razorpayWebhook } from './controllers/webhook.controller.js';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import pinoHttp from 'pino-http';
import mongoose from 'mongoose';
import { env } from './config/env.js';
import { logger } from './config/logger.js';
import routes from './routes/index.js';
import docsRoutes from './routes/docs.routes.js';
import { sanitizeInput, globalLimiter } from './middleware/security.js';
import { notFound, errorHandler } from './middleware/error.js';
import { UPLOAD_DIR } from './services/upload.service.js';

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use(pinoHttp({ logger, autoLogging: { ignore: (req) => req.url === '/health' } }));
  app.use(helmet());
  app.use(
    cors({
      origin(origin, cb) {
        if (!origin || env.clientUrls.includes(origin)) return cb(null, true);
        cb(null, false);
      },
      credentials: true,
      methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With', 'Idempotency-Key', 'X-Table-Session'],
    }),
  );
  app.use(compression());
  // Razorpay webhook: needs the untouched request bytes for signature verification, so it is mounted before express.json().
  app.post('/api/webhooks/razorpay', express.raw({ type: '*/*', limit: '256kb' }), razorpayWebhook);
  // Dev-only local image storage (production uses Cloudinary). Served as inert, cross-origin-readable images.
  app.use('/uploads', (_req, res, next) => { res.set({ 'Cross-Origin-Resource-Policy': 'cross-origin', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'" }); next(); }, express.static(UPLOAD_DIR, { index: false, dotfiles: 'deny', maxAge: '1d' }));
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());
  app.use(sanitizeInput);
  app.use(globalLimiter);

  app.get('/health', (_req, res) => res.json({ status: 'ok', uptime: process.uptime() }));
  app.get('/ready', (_req, res) => {
    const ok = mongoose.connection.readyState === 1;
    res.status(ok ? 200 : 503).json({ status: ok ? 'ready' : 'not_ready', db: mongoose.connection.readyState });
  });

  if (env.docsEnabled) app.use('/api', docsRoutes); // before the API router so /api/docs isn't a 404
  app.use('/api', routes);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
