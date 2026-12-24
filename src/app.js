import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';

import { env, features, envWarnings } from './config/env.js';
import { dbState, ensureDB } from './config/db.js';
import { globalLimiter } from './middlewares/rateLimit.js';
import { errorHandler } from './middlewares/error.js';
import { ApiError } from './utils/ApiError.js';

import { homeRouter, publicProductRouter, publicSellerRouter } from './modules/products/products.routes.js';
import { publicCategoryRouter, adminCategoryRouter } from './modules/categories/categories.routes.js';
import { userRouter, adminUserRouter } from './modules/users/users.routes.js';
import { uploadRouter, sellerUploadRouter } from './modules/uploads/uploads.routes.js';
import { wishlistRouter } from './modules/wishlist/wishlist.routes.js';
import { sellerProductRouter } from './modules/products/seller-products.routes.js';
import { adminProductRouter } from './modules/products/admin-products.routes.js';
import { sellerApplicationRouter, adminSellerApplicationRouter } from './modules/seller-applications/seller-applications.routes.js';
import { buyerCouponRouter, adminCouponRouter } from './modules/coupons/coupons.routes.js';
import { buyerOrderRouter, adminOrderRouter } from './modules/orders/orders.routes.js';
import { paymentRouter, adminPaymentRouter, stripeWebhookHandler } from './modules/payments/payments.routes.js';
import { downloadRouter } from './modules/downloads/downloads.routes.js';
import { reviewRouter, sellerReviewRouter, adminReviewRouter } from './modules/reviews/reviews.routes.js';
import { adminStatsRouter, buyerStatsRouter, sellerStatsRouter } from './modules/stats/stats.routes.js';
import { aiRouter } from './modules/ai/ai.routes.js';
import { contactRouter } from './modules/contact/contact.routes.js';

export const createApp = () => {
  const app = express();

  // Lazily connect on first request (needed on serverless/Vercel where there is no boot phase).
  const requireDB = async (_req, _res, next) => {
    try {
      await ensureDB();
      next();
    } catch (error) {
      console.error('[db] request connection failed:', error?.message);
      next(ApiError.unavailable('Database is temporarily unavailable. Please try again.', 'DB_UNAVAILABLE'));
    }
  };

  app.disable('x-powered-by');
  // Render/Vercel terminate TLS in front of the app; trust the first proxy for correct IPs + rate limiting.
  app.set('trust proxy', 1);

  app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use(compression());
  app.use(morgan(env.isProd ? 'tiny' : 'dev'));

  // ── CORS: strict allowlist (CLIENT_URL), never a wildcard ────────────
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || env.allowedOrigins.includes(origin)) return callback(null, true);
        return callback(new ApiError(403, 'This origin is not allowed to access the API.', 'CORS_BLOCKED'));
      },
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
      credentials: false,
      maxAge: 86_400,
    }),
  );

  // ── Stripe webhook needs the raw request body, so it is mounted BEFORE express.json() ──
  app.post(
    '/api/payments/webhook',
    express.raw({ type: 'application/json', limit: '1mb' }),
    requireDB,
    stripeWebhookHandler,
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  // ── Health check (also used by uptime pings to avoid cold starts) ────
  app.get('/api/health', async (_req, res) => {
    try {
      await ensureDB();
    } catch (error) {
      console.error('[db] health check connection failed:', error?.message);
    }
    const db = dbState();
    const healthy = db === 'connected';
    res.status(healthy ? 200 : 503).json({
      success: healthy,
      data: {
        status: healthy ? 'ok' : 'degraded',
        db,
        uptime: Math.round(process.uptime()),
        timestamp: new Date().toISOString(),
        features,
        warnings: envWarnings,
      },
    });
  });

  app.get('/', (_req, res) => {
    res.json({
      success: true,
      data: {
        name: 'PixelMart API',
        version: '1.0.0',
        message: 'PixelMart – Digital Product Marketplace REST API',
        health: '/api/health',
      },
    });
  });

  app.use('/api', globalLimiter);
  app.use('/api', requireDB);

  // ── Public ───────────────────────────────────────────────────────────
  app.use('/api/home', homeRouter);
  app.use('/api/categories', publicCategoryRouter);
  app.use('/api/products', publicProductRouter);
  app.use('/api/sellers', publicSellerRouter);
  app.use('/api/ai', aiRouter);
  app.use('/api/contact', contactRouter);

  // ── Authenticated: shared / buyer ────────────────────────────────────
  app.use('/api/uploads', uploadRouter);
  app.use('/api/users', userRouter);
  app.use('/api/wishlist', wishlistRouter);
  app.use('/api/seller-applications', sellerApplicationRouter);
  app.use('/api/reviews', reviewRouter);
  app.use('/api/coupons', buyerCouponRouter);
  app.use('/api/downloads', downloadRouter);
  app.use('/api/payments', paymentRouter);
  app.use('/api/buyer', buyerStatsRouter);
  app.use('/api/buyer/orders', buyerOrderRouter);

  // ── Seller ───────────────────────────────────────────────────────────
  app.use('/api/seller/uploads', sellerUploadRouter);
  app.use('/api/seller/products', sellerProductRouter);
  app.use('/api/seller/reviews', sellerReviewRouter);
  app.use('/api/seller', sellerStatsRouter);

  // ── Admin ────────────────────────────────────────────────────────────
  app.use('/api/admin/users', adminUserRouter);
  app.use('/api/admin/seller-applications', adminSellerApplicationRouter);
  app.use('/api/admin/products', adminProductRouter);
  app.use('/api/admin/orders', adminOrderRouter);
  app.use('/api/admin/payments', adminPaymentRouter);
  app.use('/api/admin/reviews', adminReviewRouter);
  app.use('/api/admin/coupons', adminCouponRouter);
  app.use('/api/admin/categories', adminCategoryRouter);
  app.use('/api/admin', adminStatsRouter);

  // ── 404 + central error handler (always JSON) ────────────────────────
  app.use((req, _res, next) => {
    next(ApiError.notFound(`Route not found: ${req.method} ${req.originalUrl}`, 'ROUTE_NOT_FOUND'));
  });
  app.use(errorHandler);

  return app;
};

// Default-export a real Express app instance so Vercel's Express integration can use it
// directly as the request handler. `createApp` stays available for tests/local tooling.
const app = createApp();

export default app;
