import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import { objectIdSchema, validate } from '../../middlewares/validate.js';
import { verifySeller, verifyToken } from '../../middlewares/auth.js';
import { writeLimiter } from '../../middlewares/rateLimit.js';
import { parsePagination, paginated } from '../../utils/pagination.js';
import { Product } from '../../models/Product.js';
import { PRODUCT_STATUS_VALUES, SORT_VALUES } from '../../config/constants.js';
import { sellerProduct } from '../../utils/serializers.js';
import { escapeRegex } from '../../utils/slugify.js';
import { createProductSchema, updateProductSchema } from './product.validation.js';
import {
  addProductUpdate,
  archiveSellerProduct,
  createSellerProduct,
  deleteSellerProduct,
  updateSellerProduct,
} from './seller-products.service.js';

export const sellerProductRouter = Router();
sellerProductRouter.use(verifyToken, verifySeller);

const idParams = z.object({ id: objectIdSchema(z) });

sellerProductRouter.get(
  '/',
  validate({
    query: z.object({
      status: z.enum(PRODUCT_STATUS_VALUES).optional(),
      search: z.string().trim().max(80).optional(),
      sort: z.enum(SORT_VALUES).optional(),
      page: z.coerce.number().int().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(48).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { status, search } = req.query;
    const { skip, limit, page } = parsePagination(req.query, { defaultLimit: 10 });

    const filter = { sellerId: req.user.id };
    if (status) filter.status = status;
    if (search) filter.name = new RegExp(escapeRegex(search), 'i');

    const [docs, total] = await Promise.all([
      Product.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Product.countDocuments(filter),
    ]);

    return sendSuccess(res, docs.map(sellerProduct), { meta: paginated([], total, page, limit).meta });
  }),
);

sellerProductRouter.post(
  '/',
  writeLimiter,
  validate({ body: createProductSchema }),
  asyncHandler(async (req, res) => {
    const product = await createSellerProduct(req.user, req.body);
    return sendCreated(res, product, {
      message: 'Product submitted for review. It will appear in the marketplace once approved.',
    });
  }),
);

sellerProductRouter.get(
  '/:id',
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const product = await Product.findOne({ _id: req.params.id, sellerId: req.user.id }).lean();
    if (!product) throw ApiError.notFound('Product not found.', 'PRODUCT_NOT_FOUND');
    return sendSuccess(res, sellerProduct(product));
  }),
);

sellerProductRouter.patch(
  '/:id',
  writeLimiter,
  validate({ params: idParams, body: updateProductSchema }),
  asyncHandler(async (req, res) => {
    const product = await updateSellerProduct(req.user, req.params.id, req.body);
    return sendSuccess(res, product, {
      message: 'Product updated and sent back to admin review.',
    });
  }),
);

sellerProductRouter.delete(
  '/:id',
  writeLimiter,
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const result = await deleteSellerProduct(req.user, req.params.id);
    return sendSuccess(res, result, {
      message: result.archived
        ? 'This product has paid sales, so it was archived instead of deleted.'
        : 'Product deleted.',
    });
  }),
);

sellerProductRouter.post(
  '/:id/archive',
  writeLimiter,
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const product = await archiveSellerProduct(req.user, req.params.id);
    return sendSuccess(res, product, { message: 'Product archived.' });
  }),
);

const updateBody = z.object({
  version: z.string().trim().max(24).optional(),
  title: z.string().trim().min(3, 'Update title is too short').max(120, 'Update title is too long'),
  notes: z.string().trim().max(2000, 'Update notes are too long').optional().default(''),
});

sellerProductRouter.post(
  '/:id/updates',
  writeLimiter,
  validate({ params: idParams, body: updateBody }),
  asyncHandler(async (req, res) => {
    const product = await addProductUpdate(req.user, req.params.id, req.body);
    return sendCreated(res, product, { message: 'Update published. Buyers will see it in their library.' });
  }),
);
