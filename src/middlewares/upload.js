import multer from 'multer';
import path from 'node:path';
import { FILE_MIME_TYPES, FILE_TYPES, IMAGE_MIME_TYPES, LIMITS } from '../config/constants.js';
import { ApiError } from '../utils/ApiError.js';

const storage = multer.memoryStorage();

const imageFilter = (_req, file, cb) => {
  if (!IMAGE_MIME_TYPES.includes(file.mimetype)) {
    return cb(ApiError.badRequest('Only JPG, PNG, WEBP or GIF images are allowed.', 'INVALID_IMAGE_TYPE'));
  }
  return cb(null, true);
};

const productFileFilter = (_req, file, cb) => {
  const ext = path.extname(file.originalname || '').replace('.', '').toLowerCase();
  if (!FILE_TYPES.includes(ext)) {
    return cb(
      ApiError.badRequest(
        `Unsupported product file type ".${ext || 'unknown'}". Allowed: ${FILE_TYPES.join(', ')}.`,
        'INVALID_FILE_TYPE',
      ),
    );
  }
  if (file.mimetype && !FILE_MIME_TYPES.includes(file.mimetype) && !file.mimetype.startsWith('image/') && !file.mimetype.startsWith('application/')) {
    return cb(ApiError.badRequest('Unsupported product file format.', 'INVALID_FILE_TYPE'));
  }
  return cb(null, true);
};

export const uploadImage = multer({
  storage,
  limits: { fileSize: LIMITS.IMAGE_MAX_BYTES, files: 1 },
  fileFilter: imageFilter,
}).single('image');

export const uploadProductFile = multer({
  storage,
  limits: { fileSize: LIMITS.PRODUCT_FILE_MAX_BYTES, files: 1 },
  fileFilter: productFileFilter,
}).single('file');

/** Converts multer middleware into a promise so controllers can await it. */
export const runUpload = (middleware) => (req, res) =>
  new Promise((resolve, reject) => {
    middleware(req, res, (error) => (error ? reject(error) : resolve()));
  });
