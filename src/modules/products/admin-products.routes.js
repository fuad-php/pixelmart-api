import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { sendSuccess } from '../../utils/response.js';
import { objectIdSchema, validate } from '../../middlewares/validate.js';
import { verifyAdmin, verifyToken } from '../../middlewares/auth.js';
import { writeLimiter } from '../../middlewares/rateLimit.js';
import { parsePagination, paginated } from '../../utils/pagination.js';
import { Product } from '../../models/Product.js';
import { Order } from '../../models/Order.js';
import { PRODUCT_STATUS, PRODUCT_STATUS_VALUES } from '../../config/constants.js';
import { adminProduct } from '../../utils/serializers.js';
import { escapeRegex } from '../../utils/slugify.js';
import { destroyAsset } from '../../config/cloudinary.js';

export const adminProductRouter = Router();
adminProductRouter.use(verifyToken, verifyAdmin);

const idParams = z.object({ id: objectIdSchema(z) });

adminProductRouter.get(
  '/',
  validate({
    query: z.object({
      status: z.enum(PRODUCT_STATUS_VALUES).optional(),
      search: z.string().trim().max(80).optional(),
      page: z.coerce.number().int().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(48).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { status, search } = req.query;
    const { skip, limit, page } = parsePagination(req.query, { defaultLimit: 10 });

    const match = {};
    if (status) match.status = status;
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      match.$or = [{ name: regex }, { sellerName: regex }, { sellerStoreName: regex }, { categoryName: regex }];
    }

    const [rows, total] = await Promise.all([
      Product.aggregate([
        { $match: match },
        { $sort: { createdAt: -1 } },
        { $skip: skip },
        { $limit: limit },
        { $lookup: { from: 'user', localField: 'sellerId', foreignField: '_id', as: 'seller' } },
        { $unwind: { path: '$seller', preserveNullAndEmptyArrays: true } },
        { $addFields: { sellerEmail: '$seller.email' } },
        // Never let the private storage key leave the database through aggregation.
        { $unset: ['seller', 'file.key'] },
      ]),
      Product.countDocuments(match),
    ]);

    return sendSuccess(res, rows.map(adminProduct), { meta: paginated([], total, page, limit).meta });
  }),
);

const statusBody = z
  .object({
    action: z.enum(['approve', 'reject', 'archive']),
    reason: z.string().trim().max(500).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.action === 'reject' && (!data.reason || data.reason.length < 3)) {
      ctx.addIssue({ code: 'custom', path: ['reason'], message: 'A rejection reason is required (at least 3 characters)' });
    }
  });

adminProductRouter.patch(
  '/:id/status',
  writeLimiter,
  validate({ params: idParams, body: statusBody }),
  asyncHandler(async (req, res) => {
    const product = await Product.findById(req.params.id);
    if (!product) throw ApiError.notFound('Product not found.', 'PRODUCT_NOT_FOUND');

    const { action, reason } = req.body;

    if (action === 'approve') {
      product.status = PRODUCT_STATUS.APPROVED;
      product.approvedAt = new Date();
      product.rejectionReason = '';
    } else if (action === 'reject') {
      product.status = PRODUCT_STATUS.REJECTED;
      product.rejectionReason = reason;
      product.approvedAt = null;
    } else {
      product.status = PRODUCT_STATUS.ARCHIVED;
    }

    await product.save();

    const messages = {
      approve: 'Product approved and published to the marketplace.',
      reject: 'Product rejected. The seller can see your reason.',
      archive: 'Product archived.',
    };
    return sendSuccess(res, adminProduct(product), { message: messages[action] });
  }),
);

adminProductRouter.delete(
  '/:id',
  writeLimiter,
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const product = await Product.findById(req.params.id).select('+file.key');
    if (!product) throw ApiError.notFound('Product not found.', 'PRODUCT_NOT_FOUND');

    const hasPaidOrders = await Order.exists({ status: 'paid', 'items.productId': product._id });
    if (hasPaidOrders) {
      throw ApiError.conflict(
        'This product has paid orders. Archive it instead so buyers keep their downloads.',
        'PRODUCT_HAS_SALES',
      );
    }

    await Product.deleteOne({ _id: product._id });
    Promise.allSettled([
      destroyAsset(product.file?.key, { resourceType: 'raw', deliveryType: 'private' }),
      product.thumbnail?.publicId ? destroyAsset(product.thumbnail.publicId) : null,
      ...(product.previewImages || []).map((image) => (image.publicId ? destroyAsset(image.publicId) : null)),
    ]).catch(() => {});

    return sendSuccess(res, { id: String(product._id), deleted: true }, { message: 'Product deleted.' });
  }),
);
