import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import { objectIdSchema, validate } from '../../middlewares/validate.js';
import { verifyAdmin, verifyBuyer, verifyToken } from '../../middlewares/auth.js';
import { writeLimiter } from '../../middlewares/rateLimit.js';
import { getPlatformConfig, mutatePlatform } from '../platform/platform.service.js';
import { normalizeCode, couponShape, validateCouponForUser } from './coupons.service.js';
import { loadCart } from '../orders/orders.service.js';

// ── Buyer: preview a coupon against the current cart ──────────────────
export const buyerCouponRouter = Router();
buyerCouponRouter.use(verifyToken, verifyBuyer);

const previewSchema = z.object({
  code: z.string().trim().min(2, 'Enter a coupon code').max(24),
  productIds: z.array(objectIdSchema(z)).min(1, 'Your cart is empty').max(20),
});

buyerCouponRouter.post(
  '/validate',
  writeLimiter,
  validate({ body: previewSchema }),
  asyncHandler(async (req, res) => {
    const { items } = await loadCart(req.user, req.body.productIds);
    if (items.length === 0) {
      throw ApiError.badRequest('You already own all of the selected products.', 'ALREADY_OWNED');
    }
    const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
    const coupon = await validateCouponForUser(req.body.code, subtotal, req.user.id);
    return sendSuccess(res, {
      coupon,
      subtotal,
      discount: coupon.discountAmount,
      total: subtotal - coupon.discountAmount,
    });
  }),
);

// ── Admin: manage embedded coupons ────────────────────────────────────
export const adminCouponRouter = Router();
adminCouponRouter.use(verifyToken, verifyAdmin);

adminCouponRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    const { coupons } = await getPlatformConfig();
    const sorted = [...coupons].sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    return sendSuccess(res, sorted.map(couponShape));
  }),
);

const codeSchema = z
  .string()
  .trim()
  .transform((value) => value.toUpperCase())
  .refine((value) => /^[A-Z0-9_-]{3,20}$/.test(value), 'Code must be 3–20 characters: letters, numbers, - or _');

const baseCoupon = z.object({
  code: codeSchema,
  type: z.enum(['percent', 'fixed']),
  value: z.number().int('Value must be a whole number').positive('Value must be greater than zero'),
  minOrder: z.number().int().min(0).max(10_000_000).optional().default(0),
  maxUses: z.number().int().min(1).max(1_000_000).nullable().optional().default(null),
  expiresAt: z.coerce.date({ error: 'Expiry date is required' }),
  active: z.boolean().optional().default(true),
});

const createCouponSchema = baseCoupon.superRefine((data, ctx) => {
  if (data.type === 'percent' && data.value > 90) {
    ctx.addIssue({ code: 'custom', path: ['value'], message: 'Percentage discount cannot exceed 90%' });
  }
  if (data.type === 'fixed' && data.value < 100) {
    ctx.addIssue({ code: 'custom', path: ['value'], message: 'Fixed discount must be at least $1.00' });
  }
  if (data.expiresAt.getTime() <= Date.now()) {
    ctx.addIssue({ code: 'custom', path: ['expiresAt'], message: 'Expiry date must be in the future' });
  }
});

adminCouponRouter.post(
  '/',
  writeLimiter,
  validate({ body: createCouponSchema }),
  asyncHandler(async (req, res) => {
    const body = req.body;
    const created = await mutatePlatform((platform) => {
      if (platform.coupons.some((coupon) => normalizeCode(coupon.code) === body.code)) {
        throw ApiError.conflict('A coupon with this code already exists.', 'COUPON_EXISTS');
      }
      const coupon = {
        _id: new mongoose.Types.ObjectId(),
        code: body.code,
        type: body.type,
        value: body.value,
        minOrder: body.minOrder,
        maxUses: body.maxUses,
        usedCount: 0,
        usedBy: [],
        expiresAt: body.expiresAt,
        active: body.active,
        createdAt: new Date(),
      };
      platform.coupons.push(coupon);
      return coupon;
    });
    return sendCreated(res, couponShape(created), { message: 'Coupon created.' });
  }),
);

const updateCouponSchema = z
  .object({
    type: z.enum(['percent', 'fixed']).optional(),
    value: z.number().int().positive().optional(),
    minOrder: z.number().int().min(0).max(10_000_000).optional(),
    maxUses: z.number().int().min(1).max(1_000_000).nullable().optional(),
    expiresAt: z.coerce.date().optional(),
    active: z.boolean().optional(),
  })
  .refine((data) => Object.keys(data).length > 0, 'Nothing to update');

adminCouponRouter.patch(
  '/:id',
  writeLimiter,
  validate({ params: z.object({ id: objectIdSchema(z) }), body: updateCouponSchema }),
  asyncHandler(async (req, res) => {
    const updated = await mutatePlatform((platform) => {
      const coupon = platform.coupons.find((item) => String(item._id) === req.params.id);
      if (!coupon) throw ApiError.notFound('Coupon not found.', 'COUPON_NOT_FOUND');

      const next = { ...coupon, ...req.body };
      if (next.type === 'percent' && next.value > 90) {
        throw ApiError.badRequest('Percentage discount cannot exceed 90%.', 'VALIDATION_ERROR', [
          { field: 'value', message: 'Percentage discount cannot exceed 90%' },
        ]);
      }
      if (next.type === 'fixed' && next.value < 100) {
        throw ApiError.badRequest('Fixed discount must be at least $1.00.', 'VALIDATION_ERROR', [
          { field: 'value', message: 'Fixed discount must be at least $1.00' },
        ]);
      }
      Object.assign(coupon, req.body);
      return coupon;
    });
    return sendSuccess(res, couponShape(updated), { message: 'Coupon updated.' });
  }),
);

adminCouponRouter.delete(
  '/:id',
  writeLimiter,
  validate({ params: z.object({ id: objectIdSchema(z) }) }),
  asyncHandler(async (req, res) => {
    await mutatePlatform((platform) => {
      const exists = platform.coupons.some((item) => String(item._id) === req.params.id);
      if (!exists) throw ApiError.notFound('Coupon not found.', 'COUPON_NOT_FOUND');
      platform.coupons = platform.coupons.filter((item) => String(item._id) !== req.params.id);
    });
    return sendSuccess(res, { id: req.params.id, deleted: true }, { message: 'Coupon deleted.' });
  }),
);
