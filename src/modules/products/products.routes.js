import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { sendSuccess } from '../../utils/response.js';
import { parsePagination, paginated } from '../../utils/pagination.js';
import { objectIdSchema, validate } from '../../middlewares/validate.js';
import { optionalAuth } from '../../middlewares/auth.js';
import { FILE_TYPES, SORT_OPTIONS, SORT_VALUES } from '../../config/constants.js';
import { Product } from '../../models/Product.js';
import {
  getCreatorProfile,
  getFeaturedCreators,
  getHomePayload,
  getProductBySlug,
  getProductReviews,
  listPublicProducts,
} from './products.service.js';

// ── GET /api/products ─────────────────────────────────────────────────
export const publicProductRouter = Router();

const listQuerySchema = z.object({
  q: z.string().trim().max(80).optional(),
  category: z.string().trim().max(60).optional(),
  // Prices arrive in dollars from the URL and are converted to integer cents.
  minPrice: z.coerce.number().min(0).max(100000).optional(),
  maxPrice: z.coerce.number().min(0).max(100000).optional(),
  rating: z.coerce.number().min(0).max(5).optional(),
  fileType: z.enum(FILE_TYPES).optional(),
  sort: z.enum(SORT_VALUES).optional().default(SORT_OPTIONS.NEWEST),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(48).optional(),
});

publicProductRouter.get(
  '/',
  validate({ query: listQuerySchema }),
  asyncHandler(async (req, res) => {
    const q = req.query;
    const pagination = parsePagination(q);
    const { items, total } = await listPublicProducts(
      {
        q: q.q || undefined,
        category: q.category || undefined,
        minPrice: q.minPrice !== undefined ? Math.round(q.minPrice * 100) : undefined,
        maxPrice: q.maxPrice !== undefined ? Math.round(q.maxPrice * 100) : undefined,
        rating: q.rating !== undefined && q.rating > 0 ? q.rating : undefined,
        fileType: q.fileType || undefined,
        sort: q.sort,
      },
      pagination,
    );

    return sendSuccess(res, items, { meta: paginated([], total, pagination.page, pagination.limit).meta });
  }),
);

publicProductRouter.get(
  '/:slug',
  optionalAuth,
  asyncHandler(async (req, res) => {
    const slug = String(req.params.slug || '').trim().toLowerCase().slice(0, 120);
    const payload = await getProductBySlug(slug, req.user?.id || null);
    return sendSuccess(res, payload);
  }),
);

publicProductRouter.get(
  '/:slug/reviews',
  asyncHandler(async (req, res) => {
    const slug = String(req.params.slug || '').trim().toLowerCase().slice(0, 120);
    const product = await Product.findOne({ slug, status: 'approved' }).select('_id').lean();
    if (!product) throw ApiError.notFound('This product is not available.', 'PRODUCT_NOT_FOUND');

    const pagination = parsePagination(req.query, { defaultLimit: 5, maxLimit: 30 });
    const { items, total, summary } = await getProductReviews(product, pagination);
    return sendSuccess(res, { items, summary }, { meta: paginated([], total, pagination.page, pagination.limit).meta });
  }),
);

// ── GET /api/home ─────────────────────────────────────────────────────
export const homeRouter = Router();

homeRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const payload = await getHomePayload();
    return sendSuccess(res, payload);
  }),
);

// ── GET /api/sellers/featured + /api/sellers/:id ──────────────────────
export const publicSellerRouter = Router();

publicSellerRouter.get(
  '/featured',
  asyncHandler(async (_req, res) => {
    return sendSuccess(res, await getFeaturedCreators(4));
  }),
);

publicSellerRouter.get(
  '/:id',
  validate({ params: z.object({ id: objectIdSchema(z) }) }),
  asyncHandler(async (req, res) => {
    const pagination = parsePagination(req.query, { defaultLimit: 12 });
    const { creator, items, total } = await getCreatorProfile(req.params.id, pagination);
    return sendSuccess(res, { creator, items }, { meta: paginated([], total, pagination.page, pagination.limit).meta });
  }),
);
