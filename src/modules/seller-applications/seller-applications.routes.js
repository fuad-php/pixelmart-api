import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import { objectIdSchema, validate } from '../../middlewares/validate.js';
import { verifyAdmin, verifyBuyer, verifyToken } from '../../middlewares/auth.js';
import { writeLimiter } from '../../middlewares/rateLimit.js';
import { parsePagination, paginated } from '../../utils/pagination.js';
import { SellerApplication } from '../../models/SellerApplication.js';
import { User } from '../../models/User.js';
import { APPLICATION_STATUS, ROLES } from '../../config/constants.js';
import { escapeRegex } from '../../utils/slugify.js';

const applicationShape = (app) => {
  if (!app) return null;
  const a = typeof app.toObject === 'function' ? app.toObject() : app;
  return {
    id: String(a._id),
    userId: String(a.userId),
    userEmail: a.userEmail || '',
    userName: a.userName || '',
    userImage: a.userImage || null,
    storeName: a.storeName,
    storeDescription: a.storeDescription,
    portfolioUrl: a.portfolioUrl || '',
    experience: a.experience || '',
    contactPhone: a.contactPhone || '',
    status: a.status,
    rejectionReason: a.rejectionReason || '',
    reviewedAt: a.reviewedAt || null,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
  };
};

// ── Buyer: apply / check status ───────────────────────────────────────
export const sellerApplicationRouter = Router();
sellerApplicationRouter.use(verifyToken);

sellerApplicationRouter.get(
  '/me',
  asyncHandler(async (req, res) => {
    const application = await SellerApplication.findOne({ userId: req.user.id }).lean();
    return sendSuccess(res, { application: applicationShape(application), role: req.user.role });
  }),
);

const applicationBody = z.object({
  storeName: z.string().trim().min(3, 'Store name must be at least 3 characters').max(80, 'Store name is too long'),
  storeDescription: z
    .string()
    .trim()
    .min(20, 'Store description must be at least 20 characters')
    .max(1000, 'Store description is too long'),
  portfolioUrl: z.union([z.string().trim().url('Portfolio link must be a valid URL'), z.literal('')]).optional().default(''),
  experience: z.string().trim().max(600, 'Experience must be 600 characters or fewer').optional().default(''),
  contactPhone: z
    .string()
    .trim()
    .max(24, 'Phone number is too long')
    .regex(/^[+()\-\s\d]*$/, 'Phone number contains invalid characters')
    .optional()
    .default(''),
});

sellerApplicationRouter.post(
  '/',
  verifyBuyer,
  writeLimiter,
  validate({ body: applicationBody }),
  asyncHandler(async (req, res) => {
    const existing = await SellerApplication.findOne({ userId: req.user.id });

    if (existing?.status === APPLICATION_STATUS.PENDING) {
      throw ApiError.conflict('Your application is already pending review.', 'APPLICATION_PENDING');
    }
    if (existing?.status === APPLICATION_STATUS.APPROVED) {
      throw ApiError.conflict('Your seller application is already approved.', 'APPLICATION_APPROVED');
    }

    const data = {
      userId: req.user.id,
      userEmail: req.user.email,
      userName: req.user.name,
      userImage: req.user.image || null,
      ...req.body,
      status: APPLICATION_STATUS.PENDING,
      rejectionReason: '',
      reviewedBy: null,
      reviewedAt: null,
    };

    let application;
    if (existing) {
      // Re-apply after a rejection: reset the same document back to pending.
      Object.assign(existing, data);
      application = await existing.save();
    } else {
      application = await SellerApplication.create(data);
    }

    return sendCreated(res, applicationShape(application), {
      message: 'Application submitted. An admin will review it shortly.',
    });
  }),
);

// ── Admin: review applications ────────────────────────────────────────
export const adminSellerApplicationRouter = Router();
adminSellerApplicationRouter.use(verifyToken, verifyAdmin);

adminSellerApplicationRouter.get(
  '/',
  validate({
    query: z.object({
      status: z.enum(Object.values(APPLICATION_STATUS)).optional(),
      search: z.string().trim().max(80).optional(),
      page: z.coerce.number().int().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(50).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { skip, limit, page } = parsePagination(req.query, { defaultLimit: 10 });
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.search) {
      const regex = new RegExp(escapeRegex(req.query.search), 'i');
      filter.$or = [{ storeName: regex }, { userEmail: regex }, { userName: regex }];
    }

    const [docs, total] = await Promise.all([
      SellerApplication.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      SellerApplication.countDocuments(filter),
    ]);

    return sendSuccess(res, docs.map(applicationShape), { meta: paginated([], total, page, limit).meta });
  }),
);

const decisionSchema = z
  .object({
    action: z.enum(['approve', 'reject']),
    reason: z.string().trim().max(500).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.action === 'reject' && (!data.reason || data.reason.length < 3)) {
      ctx.addIssue({ code: 'custom', path: ['reason'], message: 'A rejection reason is required (at least 3 characters)' });
    }
  });

adminSellerApplicationRouter.patch(
  '/:id',
  writeLimiter,
  validate({ params: z.object({ id: objectIdSchema(z) }), body: decisionSchema }),
  asyncHandler(async (req, res) => {
    const application = await SellerApplication.findById(req.params.id);
    if (!application) throw ApiError.notFound('Application not found.', 'APPLICATION_NOT_FOUND');
    if (application.status !== APPLICATION_STATUS.PENDING) {
      throw ApiError.conflict('This application has already been reviewed.', 'APPLICATION_ALREADY_REVIEWED');
    }

    const { action, reason } = req.body;
    application.reviewedBy = req.user.id;
    application.reviewedAt = new Date();

    if (action === 'approve') {
      application.status = APPLICATION_STATUS.APPROVED;
      application.rejectionReason = '';
      await application.save();

      // Approval is the only path that promotes a buyer to seller.
      await User.updateOne(
        { _id: application.userId },
        {
          $set: {
            role: ROLES.SELLER,
            'store.name': application.storeName,
            'store.description': application.storeDescription,
            'store.contactPhone': application.contactPhone || '',
            'store.portfolioUrl': application.portfolioUrl || '',
          },
        },
      );

      return sendSuccess(res, applicationShape(application), {
        message: `${application.userName || 'The applicant'} is now a seller.`,
      });
    }

    application.status = APPLICATION_STATUS.REJECTED;
    application.rejectionReason = reason;
    await application.save();

    return sendSuccess(res, applicationShape(application), {
      message: 'Application rejected. The applicant can see your reason and re-apply.',
    });
  }),
);
