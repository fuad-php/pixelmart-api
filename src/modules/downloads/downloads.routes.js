import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { sendSuccess } from '../../utils/response.js';
import { objectIdSchema, validate } from '../../middlewares/validate.js';
import { verifyBuyer, verifyToken } from '../../middlewares/auth.js';
import { checkoutLimiter } from '../../middlewares/rateLimit.js';
import { Product } from '../../models/Product.js';
import { Order } from '../../models/Order.js';
import { User } from '../../models/User.js';
import { ORDER_STATUS, PRODUCT_STATUS } from '../../config/constants.js';
import { createPrivateDownloadUrl, isCloudinaryEnabled } from '../../config/cloudinary.js';

export const downloadRouter = Router();
downloadRouter.use(verifyToken, verifyBuyer);

const DOWNLOAD_TTL_SECONDS = 300;

downloadRouter.get(
  '/:productId',
  checkoutLimiter,
  validate({ params: z.object({ productId: objectIdSchema(z) }) }),
  asyncHandler(async (req, res) => {
    const { productId } = req.params;

    // Paid-order ownership check: the buyer must own this product to download it.
    const order = await Order.findOne({
      buyerId: req.user.id,
      status: ORDER_STATUS.PAID,
      'items.productId': productId,
    })
      .select('_id orderNumber')
      .lean();

    if (!order) {
      throw ApiError.forbidden('Purchase this product to unlock its download.', 'NOT_PURCHASED');
    }

    // Select the private key plus the sibling metadata explicitly: selecting `file` together
    // with `+file.key` triggers a MongoDB path collision (code 31249).
    const product = await Product.findById(productId).select('+file.key +file.name +file.format +file.bytes name slug status').lean();
    if (!product || !product.file?.key) {
      throw ApiError.notFound('The file for this product is unavailable. Please contact support.', 'FILE_UNAVAILABLE');
    }
    if (product.status === PRODUCT_STATUS.PENDING || product.status === PRODUCT_STATUS.REJECTED) {
      throw ApiError.notFound('This product is temporarily unavailable for download.', 'FILE_UNAVAILABLE');
    }
    if (!isCloudinaryEnabled()) {
      throw ApiError.unavailable('Downloads are temporarily unavailable. Please try again later.', 'STORAGE_NOT_CONFIGURED');
    }

    const format = product.file.format || product.fileType || 'zip';
    const { url, expiresAt } = createPrivateDownloadUrl(product.file.key, format, DOWNLOAD_TTL_SECONDS);

    // Track recently accessed downloads for the buyer dashboard.
    const now = new Date();
    const updated = await User.updateOne(
      { _id: req.user.id, 'downloads.productId': product._id },
      { $set: { 'downloads.$.lastAccessedAt': now }, $inc: { 'downloads.$.count': 1 } },
    );
    if (!updated.matchedCount) {
      await User.updateOne(
        { _id: req.user.id },
        { $push: { downloads: { productId: product._id, lastAccessedAt: now, count: 1 } } },
      );
    }

    const fileName = `${product.slug || 'pixelmart-asset'}.${format}`;
    return sendSuccess(res, { url, expiresAt, fileName, productName: product.name, orderNumber: order.orderNumber });
  }),
);
