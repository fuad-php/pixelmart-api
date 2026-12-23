import { Router } from 'express';
import path from 'node:path';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { sendCreated } from '../../utils/response.js';
import { verifySeller, verifyToken } from '../../middlewares/auth.js';
import { runUpload, uploadImage, uploadProductFile } from '../../middlewares/upload.js';
import { uploadLimiter } from '../../middlewares/rateLimit.js';
import { requireCloudinary, uploadBuffer } from '../../config/cloudinary.js';
import { signUploadToken } from '../../utils/signedToken.js';
import { FILE_TYPES } from '../../config/constants.js';

/** POST /api/uploads/image — any authenticated user (avatars, thumbnails, previews). */
export const uploadRouter = Router();

uploadRouter.post(
  '/image',
  verifyToken,
  uploadLimiter,
  asyncHandler(async (req, res) => {
    await runUpload(uploadImage)(req, res);
    if (!req.file) throw ApiError.badRequest('No image was uploaded.', 'NO_FILE');
    requireCloudinary();

    const result = await uploadBuffer(req.file.buffer, {
      folder: 'pixelmart/images',
      resourceType: 'image',
      deliveryType: 'upload',
    });

    return sendCreated(res, {
      url: result.secure_url,
      publicId: result.public_id,
      width: result.width,
      height: result.height,
    });
  }),
);

/** POST /api/seller/uploads/product-file — private raw file, returns a signed short-lived token. */
export const sellerUploadRouter = Router();

sellerUploadRouter.post(
  '/product-file',
  verifyToken,
  verifySeller,
  uploadLimiter,
  asyncHandler(async (req, res) => {
    await runUpload(uploadProductFile)(req, res);
    if (!req.file) throw ApiError.badRequest('No product file was uploaded.', 'NO_FILE');
    requireCloudinary();

    const ext = path.extname(req.file.originalname || '').replace('.', '').toLowerCase();
    if (!FILE_TYPES.includes(ext)) {
      throw ApiError.badRequest(`Unsupported product file type ".${ext || 'unknown'}".`, 'INVALID_FILE_TYPE');
    }

    const baseName =
      path
        .basename(req.file.originalname, path.extname(req.file.originalname))
        .replace(/[^a-zA-Z0-9_-]+/g, '-')
        .slice(0, 40) || 'asset';

    const result = await uploadBuffer(req.file.buffer, {
      folder: 'pixelmart/products-private',
      resourceType: 'raw',
      deliveryType: 'private',
      filename: `${baseName}-${Date.now()}.${ext}`,
      format: ext,
    });

    const token = signUploadToken({
      fileKey: result.public_id,
      sellerId: req.user.id,
      fileName: req.file.originalname,
      bytes: req.file.size,
      format: ext,
    });

    return sendCreated(res, {
      token,
      name: req.file.originalname,
      bytes: req.file.size,
      format: ext,
    });
  }),
);
