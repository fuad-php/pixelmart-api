/**
 * Wraps async route handlers so rejected promises reach the central error handler.
 * Express 5 forwards rejections automatically, but wrapping keeps behaviour explicit.
 */
export const asyncHandler = (fn) => (req, res, next) => {
  Promise.resolve(fn(req, res, next)).catch(next);
};

export default asyncHandler;
