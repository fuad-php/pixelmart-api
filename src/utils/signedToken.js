import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { ApiError } from './ApiError.js';

const b64url = (input) => Buffer.from(input).toString('base64url');

const sign = (payload) =>
  crypto.createHmac('sha256', env.fileSigningSecret).update(payload).digest('base64url');

/**
 * Issues a short-lived HMAC token that binds a Cloudinary private file key to the
 * seller who uploaded it. The product-creation endpoint only accepts keys that
 * arrive with a valid token, so a seller can never attach someone else's file.
 */
export const signUploadToken = ({ fileKey, sellerId, fileName, bytes, format }, ttlMs = 60 * 60 * 1000) => {
  const body = b64url(
    JSON.stringify({
      k: fileKey,
      s: String(sellerId),
      n: fileName,
      b: bytes,
      f: format,
      e: Date.now() + ttlMs,
    }),
  );
  return `${body}.${sign(body)}`;
};

export const verifyUploadToken = (token, sellerId) => {
  if (typeof token !== 'string' || !token.includes('.')) {
    throw ApiError.badRequest('Invalid product file token. Please upload the file again.', 'INVALID_FILE_TOKEN');
  }
  const [body, signature] = token.split('.');
  const expected = sign(body);
  const sigBuf = Buffer.from(signature);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    throw ApiError.badRequest('Invalid product file token. Please upload the file again.', 'INVALID_FILE_TOKEN');
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw ApiError.badRequest('Invalid product file token. Please upload the file again.', 'INVALID_FILE_TOKEN');
  }
  if (payload.s !== String(sellerId)) {
    throw ApiError.forbidden('This file was uploaded by a different account.', 'FILE_TOKEN_MISMATCH');
  }
  if (Date.now() > payload.e) {
    throw ApiError.badRequest('The file upload expired. Please upload the file again.', 'FILE_TOKEN_EXPIRED');
  }
  return { fileKey: payload.k, fileName: payload.n, bytes: payload.b, format: payload.f };
};
