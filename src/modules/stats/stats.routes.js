import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { sendSuccess } from '../../utils/response.js';
import { objectIdSchema, validate } from '../../middlewares/validate.js';
import { verifyAdmin, verifyBuyer, verifySeller, verifyToken } from '../../middlewares/auth.js';
import { writeLimiter } from '../../middlewares/rateLimit.js';
import { parsePagination, paginated } from '../../utils/pagination.js';
import { User } from '../../models/User.js';
import { Product } from '../../models/Product.js';
import { VERIFICATION_STATUS, PRODUCT_STATUS } from '../../config/constants.js';
import { meShape } from '../../utils/serializers.js';
import {
  getAdminOverview,
  getBuyerOverview,
  getSellerEarnings,
  getSellerOverview,
  getSellerSales,
} from './stats.service.js';

// ── Buyer dashboard ───────────────────────────────────────────────────
export const buyerStatsRouter = Router();
buyerStatsRouter.use(verifyToken, verifyBuyer);

buyerStatsRouter.get(
  '/overview',
  asyncHandler(async (req, res) => {
    return sendSuccess(res, await getBuyerOverview(req.user.id));
  }),
);

// ── Seller dashboard ──────────────────────────────────────────────────
export const sellerStatsRouter = Router();
sellerStatsRouter.use(verifyToken, verifySeller);

sellerStatsRouter.get(
  '/overview',
  asyncHandler(async (req, res) => {
    return sendSuccess(res, await getSellerOverview(req.user.id));
  }),
);

sellerStatsRouter.get(
  '/sales',
  validate({
    query: z.object({
      page: z.coerce.number().int().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(50).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { skip, limit, page } = parsePagination(req.query, { defaultLimit: 10 });
    const { items, total, totals } = await getSellerSales(req.user.id, { skip, limit });
    return sendSuccess(res, { items, totals }, { meta: paginated([], total, page, limit).meta });
  }),
);

sellerStatsRouter.get(
  '/earnings',
  asyncHandler(async (req, res) => {
    return sendSuccess(res, await getSellerEarnings(req.user.id));
  }),
);

sellerStatsRouter.get(
  '/profile',
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user.id);
    if (!user) throw ApiError.notFound('Account not found.', 'USER_NOT_FOUND');

    const [approvedProducts, totalSalesAgg] = await Promise.all([
      Product.find({ sellerId: req.user.id, status: PRODUCT_STATUS.APPROVED })
        .sort({ createdAt: -1 })
        .select('name slug thumbnail effectivePrice price ratingAvg ratingCount totalSales categoryName')
        .lean(),
      Product.aggregate([
        { $match: { sellerId: user._id, status: PRODUCT_STATUS.APPROVED } },
        { $group: { _id: null, sales: { $sum: '$totalSales' }, products: { $sum: 1 } } },
      ]),
    ]);

    return sendSuccess(res, {
      profile: meShape(user),
      approvedProducts: approvedProducts.map((product) => ({
        id: String(product._id),
        name: product.name,
        slug: product.slug,
        thumbnail: product.thumbnail?.url || '',
        categoryName: product.categoryName,
        price: product.price,
        effectivePrice: product.effectivePrice,
        ratingAvg: product.ratingAvg,
        ratingCount: product.ratingCount,
        totalSales: product.totalSales,
      })),
      stats: { approvedProducts: totalSalesAgg[0]?.products || 0, totalSales: totalSalesAgg[0]?.sales || 0 },
    });
  }),
);

const phoneSchema = z
  .string()
  .trim()
  .max(24, 'Phone number is too long')
  .regex(/^[+()\-\s\d]*$/, 'Phone number contains invalid characters');

const sellerProfileSchema = z
  .object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(60, 'Name is too long').optional(),
    image: z.union([z.string().trim().url('Profile image must be a valid URL'), z.literal(''), z.null()]).optional(),
    bio: z.string().trim().max(600, 'Bio must be 600 characters or fewer').optional(),
    storeName: z.string().trim().min(3, 'Store name must be at least 3 characters').max(80, 'Store name is too long').optional(),
    storeDescription: z
      .string()
      .trim()
      .min(10, 'Store description must be at least 10 characters')
      .max(600, 'Store description must be 600 characters or fewer')
      .optional(),
    contactPhone: phoneSchema.optional(),
    portfolioUrl: z.union([z.string().trim().url('Portfolio link must be a valid URL'), z.literal('')]).optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, 'Nothing to update');

sellerStatsRouter.patch(
  '/profile',
  writeLimiter,
  validate({ body: sellerProfileSchema }),
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user.id);
    if (!user) throw ApiError.notFound('Account not found.', 'USER_NOT_FOUND');

    const body = req.body;
    const store = { ...(user.store?.toObject?.() || user.store || {}) };

    if (body.name !== undefined) user.name = body.name;
    if (body.image !== undefined) user.image = body.image || null;
    if (body.bio !== undefined) user.bio = body.bio;
    if (body.storeName !== undefined) store.name = body.storeName;
    if (body.storeDescription !== undefined) store.description = body.storeDescription;
    if (body.contactPhone !== undefined) store.contactPhone = body.contactPhone;
    if (body.portfolioUrl !== undefined) store.portfolioUrl = body.portfolioUrl;
    user.store = store;
    await user.save();

    // Keep the denormalized seller name on products in sync with the store profile.
    if (body.storeName !== undefined || body.name !== undefined) {
      await Product.updateMany(
        { sellerId: user._id },
        { $set: { sellerName: user.name || '', sellerStoreName: store.name || '' } },
      );
    }

    return sendSuccess(res, meShape(user), { message: 'Store profile updated.' });
  }),
);

sellerStatsRouter.get(
  '/verification',
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user.id).select('verification').lean();
    return sendSuccess(res, user?.verification || { status: VERIFICATION_STATUS.NONE });
  }),
);

const verificationBody = z.object({
  legalName: z.string().trim().min(3, 'Legal name must be at least 3 characters').max(100, 'Legal name is too long'),
  businessType: z.string().trim().min(2, 'Business type is required').max(60, 'Business type is too long'),
  documentUrl: z.string().trim().url('Provide a valid link to your business document'),
  contactPhone: phoneSchema.optional().default(''),
});

sellerStatsRouter.post(
  '/verification',
  writeLimiter,
  validate({ body: verificationBody }),
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user.id);
    if (!user) throw ApiError.notFound('Account not found.', 'USER_NOT_FOUND');

    const current = user.verification?.status || VERIFICATION_STATUS.NONE;
    if (current === VERIFICATION_STATUS.APPROVED) {
      throw ApiError.conflict('Your store is already verified.', 'ALREADY_VERIFIED');
    }
    if (current === VERIFICATION_STATUS.PENDING) {
      throw ApiError.conflict('Your verification request is already pending review.', 'VERIFICATION_PENDING');
    }

    user.verification = {
      ...req.body,
      status: VERIFICATION_STATUS.PENDING,
      submittedAt: new Date(),
      reviewedAt: null,
      reviewedBy: null,
      rejectionReason: '',
    };
    await user.save();

    return sendSuccess(res, user.verification, { message: 'Verification request submitted for review.' });
  }),
);

// ── Admin dashboard ───────────────────────────────────────────────────
export const adminStatsRouter = Router();
adminStatsRouter.use(verifyToken, verifyAdmin);

adminStatsRouter.get(
  '/overview',
  asyncHandler(async (_req, res) => {
    return sendSuccess(res, await getAdminOverview());
  }),
);

adminStatsRouter.get(
  '/verifications',
  validate({
    query: z.object({
      status: z.enum([VERIFICATION_STATUS.PENDING, VERIFICATION_STATUS.APPROVED, VERIFICATION_STATUS.REJECTED]).optional().default(VERIFICATION_STATUS.PENDING),
      page: z.coerce.number().int().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(50).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { skip, limit, page } = parsePagination(req.query, { defaultLimit: 10 });
    const filter = { 'verification.status': req.query.status };

    const [docs, total] = await Promise.all([
      User.find(filter)
        .select('name email image store verification role status createdAt')
        .sort({ 'verification.submittedAt': -1 })
        .skip(skip)
        .limit(limit)
        .lean(),
      User.countDocuments(filter),
    ]);

    const items = docs.map((user) => ({
      userId: String(user._id),
      name: user.name || '',
      email: user.email || '',
      image: user.image || null,
      storeName: user.store?.name || '',
      role: user.role || 'buyer',
      accountStatus: user.status || 'active',
      verification: {
        status: user.verification?.status || 'none',
        legalName: user.verification?.legalName || '',
        businessType: user.verification?.businessType || '',
        documentUrl: user.verification?.documentUrl || '',
        contactPhone: user.verification?.contactPhone || '',
        submittedAt: user.verification?.submittedAt || null,
        reviewedAt: user.verification?.reviewedAt || null,
        rejectionReason: user.verification?.rejectionReason || '',
      },
    }));

    return sendSuccess(res, items, { meta: paginated([], total, page, limit).meta });
  }),
);

const verificationDecision = z
  .object({
    action: z.enum(['approve', 'reject']),
    reason: z.string().trim().max(400).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.action === 'reject' && (!data.reason || data.reason.length < 3)) {
      ctx.addIssue({ code: 'custom', path: ['reason'], message: 'A rejection reason is required (at least 3 characters)' });
    }
  });

adminStatsRouter.patch(
  '/verifications/:userId',
  writeLimiter,
  validate({ params: z.object({ userId: objectIdSchema(z) }), body: verificationDecision }),
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.params.userId);
    if (!user) throw ApiError.notFound('Seller not found.', 'USER_NOT_FOUND');
    if (user.verification?.status !== VERIFICATION_STATUS.PENDING) {
      throw ApiError.conflict('This seller has no pending verification request.', 'NO_PENDING_VERIFICATION');
    }

    user.verification.status =
      req.body.action === 'approve' ? VERIFICATION_STATUS.APPROVED : VERIFICATION_STATUS.REJECTED;
    user.verification.rejectionReason = req.body.action === 'reject' ? req.body.reason : '';
    user.verification.reviewedAt = new Date();
    user.verification.reviewedBy = req.user.id;
    await user.save();

    return sendSuccess(
      res,
      { userId: String(user._id), status: user.verification.status },
      { message: req.body.action === 'approve' ? 'Seller verified.' : 'Verification rejected.' },
    );
  }),
);
