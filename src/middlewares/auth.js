import { createRemoteJWKSet, jwtVerify } from 'jose';
import { env } from '../config/env.js';
import { ROLES, USER_STATUS } from '../config/constants.js';
import { User } from '../models/User.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const jwksUrl = new URL('/api/auth/jwks', env.betterAuthBaseUrl);
const JWT_OPTIONS = {
  issuer: env.betterAuthBaseUrl,
  audience: env.betterAuthBaseUrl,
  algorithms: ['EdDSA'],
};

let jwks = createRemoteJWKSet(jwksUrl, {
  cooldownDuration: 30_000,
  cacheMaxAge: 10 * 60_000,
  timeoutDuration: 8_000,
});

const verifyWithKeyRotationRetry = async (token) => {
  try {
    return await jwtVerify(token, jwks, JWT_OPTIONS);
  } catch (error) {
    // Keys may have rotated: refresh the JWKS once and retry.
    if (error?.code === 'ERR_JWKS_NO_MATCHING_KEY') {
      jwks = createRemoteJWKSet(jwksUrl, { cooldownDuration: 0, cacheMaxAge: 10 * 60_000, timeoutDuration: 8_000 });
      return jwtVerify(token, jwks, JWT_OPTIONS);
    }
    throw error;
  }
};

/** Pre-warms the JWKS cache so the first authenticated request is fast. */
export const warmUpJwks = async () => {
  try {
    await fetch(jwksUrl, { signal: AbortSignal.timeout(8000) });
  } catch {
    // Non-fatal: the client URL may not be reachable yet during boot.
  }
};

const extractBearer = (req) => {
  const header = req.headers.authorization || '';
  const [scheme, token] = header.split(' ');
  if (!token || scheme?.toLowerCase() !== 'bearer') return null;
  return token.trim();
};

const authenticate = async (token) => {
  let payload;
  try {
    ({ payload } = await verifyWithKeyRotationRetry(token));
  } catch (error) {
    const code = error?.code;
    if (code === 'ERR_JWT_EXPIRED') {
      throw ApiError.unauthorized('Your session has expired. Please sign in again.', 'TOKEN_EXPIRED');
    }
    if (code === 'ERR_JWKS_TIMEOUT' || code === 'ERR_JOSEError' || error?.name === 'TypeError' || error?.name === 'TimeoutError') {
      throw ApiError.unavailable('Authentication service is temporarily unreachable. Please retry.', 'AUTH_UNAVAILABLE');
    }
    throw ApiError.unauthorized('Invalid authentication token.', 'INVALID_TOKEN');
  }

  if (!payload?.sub) {
    throw ApiError.unauthorized('Invalid authentication token.', 'INVALID_TOKEN');
  }

  // Role and blocked status always come from the database, never from the token.
  const user = await User.findById(payload.sub).select('name email image role status').lean();
  if (!user) {
    throw ApiError.unauthorized('This account no longer exists.', 'USER_NOT_FOUND');
  }
  if (user.status === USER_STATUS.BLOCKED) {
    throw ApiError.forbidden('Your account has been blocked by an administrator.', 'ACCOUNT_BLOCKED');
  }

  return {
    id: String(user._id),
    name: user.name || '',
    email: user.email || '',
    image: user.image || null,
    role: user.role || ROLES.BUYER,
    status: user.status || USER_STATUS.ACTIVE,
  };
};

/** Requires a valid Better Auth JWT. Rejects with 401/403 otherwise. */
export const verifyToken = asyncHandler(async (req, _res, next) => {
  const token = extractBearer(req);
  if (!token) {
    throw ApiError.unauthorized('Authentication token is missing.', 'NO_TOKEN');
  }
  req.user = await authenticate(token);
  next();
});

/** Attaches req.user when a valid token is present; otherwise continues anonymously. */
export const optionalAuth = asyncHandler(async (req, _res, next) => {
  const token = extractBearer(req);
  if (!token) return next();
  try {
    req.user = await authenticate(token);
  } catch {
    req.user = undefined;
  }
  return next();
});

/** Allows only the listed roles. Must run after verifyToken. */
export const verifyRole = (...roles) => (req, _res, next) => {
  if (!req.user) return next(ApiError.unauthorized('Authentication required.', 'NO_TOKEN'));
  if (!roles.includes(req.user.role)) {
    return next(ApiError.forbidden('You do not have permission to access this resource.', 'FORBIDDEN'));
  }
  return next();
};

export const verifyAdmin = verifyRole(ROLES.ADMIN);
export const verifySeller = verifyRole(ROLES.SELLER);
export const verifyBuyer = verifyRole(ROLES.BUYER);

export default verifyToken;
