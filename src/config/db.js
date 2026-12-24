import mongoose from 'mongoose';
import { env } from './env.js';

const READY_STATES = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

export const connectDB = async () => {
  mongoose.set('strictQuery', true);
  await mongoose.connect(env.MONGODB_URI, {
    dbName: env.MONGODB_DB_NAME,
    serverSelectionTimeoutMS: 10_000,
    maxPoolSize: 10,
    minPoolSize: 0,
  });
  return mongoose.connection;
};

let connecting = null;

/**
 * Serverless-safe lazy connection. On Vercel there is no boot phase that calls
 * connectDB(), so each cold instance connects on its first request (and reuses
 * the cached connection for subsequent requests). Concurrent callers share one
 * in-flight connect attempt.
 */
export const ensureDB = async () => {
  if (mongoose.connection.readyState === 1) return mongoose.connection;
  if (!connecting) {
    connecting = connectDB().finally(() => {
      connecting = null;
    });
  }
  return connecting;
};

export const dbState = () => READY_STATES[mongoose.connection.readyState] || 'unknown';

export const disconnectDB = async () => {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
};

export default connectDB;
