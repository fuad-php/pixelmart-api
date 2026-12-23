import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { sendSuccess } from '../../utils/response.js';
import { validate, objectIdSchema } from '../../middlewares/validate.js';
import { verifyAdmin, verifyToken } from '../../middlewares/auth.js';
import { writeLimiter } from '../../middlewares/rateLimit.js';
import { User } from '../../models/User.js';
import { Order } from '../../models/Order.js';
import { Product } from '../../models/Product.js';
import { SellerApplication } from '../../models/SellerApplication.js';
import { ROLES, ROLE_VALUES, USER_STATUS } from '../../config/constants.js';
import { adminUserRow, meShape } from '../../utils/serializers.js';
import { escapeRegex } from '../../utils/slugify.js';
import { parsePagination, paginated } from '../../utils/pagination.js';

// ── Current user profile (any authenticated role) ─────────────────────
export const userRouter = Router();
userRouter.use(verifyToken);

userRouter.get(
  '/me',
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.user.id);
    if (!user) throw ApiError.notFound('Account not found.', 'USER_NOT_FOUND');
    return sendSuccess(res, meShape(user));
  }),
);

const updateMeSchema = z
  .object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(60, 'Name is too long').optional(),
    image: z
      .union([z.string().trim().url('Profile image must be a valid URL'), z.literal(''), z.null()])
      .optional(),
    phone: z
      .string()
      .trim()
      .max(24, 'Phone number is too long')
      .regex(/^[+()\-\s\d]*$/, 'Phone number contains invalid characters')
      .optional(),
    bio: z.string().trim().max(600, 'Bio must be 600 characters or fewer').optional(),
  })
  .strict();

userRouter.patch(
  '/me',
  writeLimiter,
  validate({ body: updateMeSchema }),
  asyncHandler(async (req, res) => {
    // Only permitted profile fields are accepted (schema is strict).
    // role, status, email, wishlist, platform etc. can never be changed here.
    const updates = { ...req.body };
    if (updates.image === '') updates.image = null;

    const user = await User.findByIdAndUpdate(req.user.id, { $set: updates }, { new: true, runValidators: true });
    if (!user) throw ApiError.notFound('Account not found.', 'USER_NOT_FOUND');
    return sendSuccess(res, meShape(user), { message: 'Profile updated successfully.' });
  }),
);

// ── Admin user management ─────────────────────────────────────────────
export const adminUserRouter = Router();
adminUserRouter.use(verifyToken, verifyAdmin);

const listQuerySchema = z.object({
  search: z.string().trim().max(80).optional(),
  role: z.enum(ROLE_VALUES).optional(),
  status: z.enum(Object.values(USER_STATUS)).optional(),
  page: z.coerce.number().int().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(50).optional(),
});

adminUserRouter.get(
  '/',
  validate({ query: listQuerySchema }),
  asyncHandler(async (req, res) => {
    const { search, role, status } = req.query;
    const { skip, limit, page } = parsePagination(req.query, { defaultLimit: 10 });
    const filter = {};
    if (role) filter.role = role;
    if (status) filter.status = status;
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ name: regex }, { email: regex }];
    }

    const [docs, total] = await Promise.all([
      User.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      User.countDocuments(filter),
    ]);

    return sendSuccess(res, docs.map(adminUserRow), { meta: paginated([], total, page, limit).meta });
  }),
);

adminUserRouter.get(
  '/:id',
  validate({ params: z.object({ id: objectIdSchema(z) }) }),
  asyncHandler(async (req, res) => {
    const user = await User.findById(req.params.id).lean();
    if (!user) throw ApiError.notFound('User not found.', 'USER_NOT_FOUND');

    const [orderStats, productCount, application] = await Promise.all([
      Order.aggregate([
        { $match: { buyerId: user._id, status: 'paid' } },
        { $group: { _id: null, orders: { $sum: 1 }, spent: { $sum: '$total' } } },
      ]),
      Product.countDocuments({ sellerId: user._id }),
      SellerApplication.findOne({ userId: user._id }).select('status storeName createdAt reviewedAt rejectionReason').lean(),
    ]);

    return sendSuccess(res, {
      ...adminUserRow(user),
      phone: user.phone || '',
      bio: user.bio || '',
      store: user.store || {},
      verification: user.verification || { status: 'none' },
      wishlistCount: Array.isArray(user.wishlist) ? user.wishlist.length : 0,
      stats: {
        paidOrders: orderStats[0]?.orders || 0,
        totalSpent: orderStats[0]?.spent || 0,
        products: productCount,
      },
      application: application || null,
    });
  }),
);

const assertAnotherActiveAdminExists = async (target) => {
  if (target.role !== ROLES.ADMIN || target.status !== USER_STATUS.ACTIVE) return;
  const others = await User.countDocuments({
    role: ROLES.ADMIN,
    status: USER_STATUS.ACTIVE,
    _id: { $ne: target._id },
  });
  if (others === 0) {
    throw ApiError.badRequest(
      'This is the only active admin account. Promote another active admin first.',
      'LAST_ADMIN',
    );
  }
};

adminUserRouter.patch(
  '/:id/role',
  writeLimiter,
  validate({
    params: z.object({ id: objectIdSchema(z) }),
    body: z.object({ role: z.enum(ROLE_VALUES, 'Role must be buyer, seller or admin') }),
  }),
  asyncHandler(async (req, res) => {
    const target = await User.findById(req.params.id);
    if (!target) throw ApiError.notFound('User not found.', 'USER_NOT_FOUND');

    if (target.role === req.body.role) {
      return sendSuccess(res, adminUserRow(target), { message: 'Role unchanged.' });
    }
    if (target.role === ROLES.ADMIN) {
      await assertAnotherActiveAdminExists(target);
    }

    target.role = req.body.role;
    await target.save();
    return sendSuccess(res, adminUserRow(target), { message: `Role updated to ${req.body.role}.` });
  }),
);

adminUserRouter.patch(
  '/:id/status',
  writeLimiter,
  validate({
    params: z.object({ id: objectIdSchema(z) }),
    body: z.object({ status: z.enum(Object.values(USER_STATUS), 'Status must be active or blocked') }),
  }),
  asyncHandler(async (req, res) => {
    const target = await User.findById(req.params.id);
    if (!target) throw ApiError.notFound('User not found.', 'USER_NOT_FOUND');

    if (req.body.status === USER_STATUS.BLOCKED) {
      if (String(target._id) === req.user.id) {
        throw ApiError.badRequest('You cannot block your own admin account.', 'CANNOT_BLOCK_SELF');
      }
      await assertAnotherActiveAdminExists(target);
    }

    target.status = req.body.status;
    await target.save();
    return sendSuccess(res, adminUserRow(target), {
      message: req.body.status === USER_STATUS.BLOCKED ? 'User blocked.' : 'User unblocked.',
    });
  }),
);
