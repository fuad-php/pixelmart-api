import app from './app.js';
import { env, envWarnings } from './config/env.js';
import { connectDB, disconnectDB } from './config/db.js';
import { warmUpJwks } from './middlewares/auth.js';

const RETRY_INTERVAL_MS = 15_000;

const start = async () => {
  let connected = false;
  try {
    await connectDB();
    connected = true;
    console.log(`[db] connected to "${env.MONGODB_DB_NAME}"`);
  } catch (error) {
    console.error('[db] initial connection failed:', error?.message);
  }

  const server = app.listen(env.PORT, () => {
    console.log(`[server] PixelMart API listening on port ${env.PORT} (${env.NODE_ENV})`);
    envWarnings.forEach((warning) => console.warn(`[config] ${warning}`));
  });

  // Warm the Better Auth JWKS cache so the first authenticated request is fast.
  warmUpJwks();

  // If MongoDB was unreachable at boot (e.g. Atlas IP allowlist still propagating), keep retrying.
  if (!connected) {
    const timer = setInterval(async () => {
      try {
        await connectDB();
        console.log('[db] reconnected');
        clearInterval(timer);
      } catch {
        // keep retrying
      }
    }, RETRY_INTERVAL_MS);
    timer.unref?.();
  }

  const shutdown = (signal) => {
    console.log(`[server] ${signal} received — shutting down gracefully`);
    server.close(async () => {
      await disconnectDB().catch(() => {});
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('unhandledRejection', (reason) => {
    console.error('[server] unhandled rejection:', reason);
  });
};

// On Vercel the exported Express app handles requests (see src/app.js); only start a
// long-running listener locally or on traditional hosts such as Render.
if (!process.env.VERCEL) {
  start();
}

export default app;
