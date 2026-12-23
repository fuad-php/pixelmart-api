import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

const handler = (_req, _res, next) => next(ApiError.tooMany());

// CORS preflights are not real API calls — never count them against a budget.
const skipPreflight = (req) => req.method === 'OPTIONS';

const makeLimiter = (windowMs, limit) =>
  rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    skip: skipPreflight,
    handler,
  });

// RATE_LIMIT_MAX lets load tests / local E2E raise the global budget without code changes.
export const globalLimiter = makeLimiter(15 * 60 * 1000, env.rateLimitMax);
export const aiLimiter = makeLimiter(60 * 1000, 12);
export const checkoutLimiter = makeLimiter(15 * 60 * 1000, 30);
export const uploadLimiter = makeLimiter(15 * 60 * 1000, 60);
export const writeLimiter = makeLimiter(15 * 60 * 1000, 180);
