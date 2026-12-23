import { env } from '../config/env.js';

/** Unknown routes: always answer with JSON so the client never receives an HTML 404 page. */
export const notFound = (req, _res, next) => {
  const error = new Error(`Route not found: ${req.method} ${req.originalUrl}`);
  error.statusCode = 404;
  error.code = 'ROUTE_NOT_FOUND';
  error.isOperational = true;
  next(error);
};

// eslint-disable-next-line no-unused-vars
export const errorHandler = (err, req, res, _next) => {
  if (res.headersSent) return;

  let status = err.statusCode || err.status || 500;
  let code = err.code || 'INTERNAL_ERROR';
  let message = err.message || 'Something went wrong on our side. Please try again.';
  let details = err.details;

  // Multer upload errors
  if (err.name === 'MulterError') {
    status = 400;
    code = err.code === 'LIMIT_FILE_SIZE' ? 'FILE_TOO_LARGE' : 'UPLOAD_ERROR';
    message =
      err.code === 'LIMIT_FILE_SIZE'
        ? 'The file is larger than the allowed limit.'
        : `Upload failed: ${err.message}`;
  }

  // Mongoose validation
  if (err.name === 'ValidationError' && err.errors) {
    status = 400;
    code = 'VALIDATION_ERROR';
    message = 'Some fields are invalid.';
    details = Object.values(err.errors).map((e) => ({ field: e.path, message: e.message }));
  }

  // Mongoose bad ObjectId
  if (err.name === 'CastError') {
    status = 400;
    code = 'INVALID_IDENTIFIER';
    message = 'Invalid identifier.';
  }

  // Mongo duplicate key
  if (err.code === 11000) {
    status = 409;
    code = 'DUPLICATE_RESOURCE';
    const fields = Object.keys(err.keyPattern || err.keyValue || {});
    message = fields.length ? `A record with this ${fields.join(', ')} already exists.` : 'A record with these details already exists.';
  }

  // Invalid JSON body
  if (err.type === 'entity.parse.failed') {
    status = 400;
    code = 'INVALID_JSON';
    message = 'Request body is not valid JSON.';
  }

  if (status >= 500) {
    console.error(`[error] ${req.method} ${req.originalUrl} →`, err);
    if (env.isProd) message = 'Something went wrong on our side. Please try again.';
  }

  res.status(status).json({
    success: false,
    message,
    code,
    ...(details ? { errors: details } : {}),
    ...(!env.isProd && status >= 500 ? { stack: err.stack } : {}),
  });
};

export default errorHandler;
