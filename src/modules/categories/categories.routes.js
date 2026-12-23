import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { CATEGORY_TINTS } from '../../config/constants.js';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import { toSlug } from '../../utils/slugify.js';
import { validate } from '../../middlewares/validate.js';
import { verifyAdmin, verifyToken } from '../../middlewares/auth.js';
import { writeLimiter } from '../../middlewares/rateLimit.js';
import { Product } from '../../models/Product.js';
import { getPlatformConfig, mutatePlatform } from '../platform/platform.service.js';

const categoryShape = (category) => ({
  id: String(category._id),
  name: category.name,
  slug: category.slug,
  description: category.description || '',
  tint: category.tint || 'mint',
  active: category.active !== false,
});

// ── Public ────────────────────────────────────────────────────────────
export const publicCategoryRouter = Router();

publicCategoryRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const { categories } = await getPlatformConfig();
    return sendSuccess(res, categories.filter((category) => category.active !== false).map(categoryShape));
  }),
);

// ── Admin ─────────────────────────────────────────────────────────────
export const adminCategoryRouter = Router();
adminCategoryRouter.use(verifyToken, verifyAdmin);

adminCategoryRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const { categories } = await getPlatformConfig();
    return sendSuccess(res, categories.map(categoryShape));
  }),
);

const createSchema = z.object({
  name: z.string().trim().min(2, 'Category name is too short').max(40, 'Category name is too long'),
  description: z.string().trim().max(160).optional().default(''),
  tint: z.enum(CATEGORY_TINTS).optional().default('mint'),
});

adminCategoryRouter.post(
  '/',
  writeLimiter,
  validate({ body: createSchema }),
  asyncHandler(async (req, res) => {
    const { name, description, tint } = req.body;
    const slug = toSlug(name);
    const created = await mutatePlatform((platform) => {
      if (platform.categories.some((category) => category.slug === slug)) {
        throw ApiError.conflict('A category with this name already exists.', 'CATEGORY_EXISTS');
      }
      const category = { _id: new mongoose.Types.ObjectId(), name, slug, description, tint, active: true };
      platform.categories.push(category);
      return category;
    });
    return sendCreated(res, categoryShape(created));
  }),
);

const updateSchema = z
  .object({
    name: z.string().trim().min(2).max(40).optional(),
    description: z.string().trim().max(160).optional(),
    tint: z.enum(CATEGORY_TINTS).optional(),
    active: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, 'Nothing to update');

adminCategoryRouter.patch(
  '/:id',
  writeLimiter,
  validate({ body: updateSchema }),
  asyncHandler(async (req, res) => {
    const updated = await mutatePlatform((platform) => {
      const category = platform.categories.find((item) => String(item._id) === req.params.id);
      if (!category) throw ApiError.notFound('Category not found.', 'CATEGORY_NOT_FOUND');
      Object.assign(category, req.body);
      return category;
    });
    return sendSuccess(res, categoryShape(updated));
  }),
);

adminCategoryRouter.delete(
  '/:id',
  writeLimiter,
  asyncHandler(async (req, res) => {
    const { categories } = await getPlatformConfig();
    const target = categories.find((item) => String(item._id) === req.params.id);
    if (!target) throw ApiError.notFound('Category not found.', 'CATEGORY_NOT_FOUND');

    const productsUsing = await Product.countDocuments({ categorySlug: target.slug });
    if (productsUsing > 0) {
      throw ApiError.conflict(
        `This category is used by ${productsUsing} product${productsUsing === 1 ? '' : 's'}. Deactivate it instead.`,
        'CATEGORY_IN_USE',
      );
    }
    await mutatePlatform((platform) => {
      platform.categories = platform.categories.filter((item) => String(item._id) !== req.params.id);
    });
    return sendSuccess(res, { id: req.params.id, deleted: true });
  }),
);
