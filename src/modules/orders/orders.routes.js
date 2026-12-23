import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { sendSuccess } from '../../utils/response.js';
import { objectIdSchema, validate } from '../../middlewares/validate.js';
import { verifyAdmin, verifyBuyer, verifyToken } from '../../middlewares/auth.js';
import { checkoutLimiter } from '../../middlewares/rateLimit.js';
import { parsePagination, paginated } from '../../utils/pagination.js';
import { Order } from '../../models/Order.js';
import { Payment } from '../../models/Payment.js';
import { ORDER_STATUS_VALUES } from '../../config/constants.js';
import { serializeOrder, serializePayment } from '../../utils/serializers.js';
import { escapeRegex } from '../../utils/slugify.js';
import { createCheckout } from './orders.service.js';

// ── Buyer orders & checkout ───────────────────────────────────────────
export const buyerOrderRouter = Router();
buyerOrderRouter.use(verifyToken, verifyBuyer);

const checkoutSchema = z.object({
  productIds: z.array(objectIdSchema(z)).min(1, 'Your cart is empty').max(20, 'Too many items in one order'),
  couponCode: z.string().trim().max(24).optional().nullable(),
});

buyerOrderRouter.post(
  '/checkout',
  checkoutLimiter,
  validate({ body: checkoutSchema }),
  asyncHandler(async (req, res) => {
    const result = await createCheckout(req.user, req.body);
    return sendSuccess(res, result, { message: 'Order created. Redirecting to secure payment…' });
  }),
);

buyerOrderRouter.get(
  '/',
  validate({
    query: z.object({
      status: z.enum(ORDER_STATUS_VALUES).optional(),
      page: z.coerce.number().int().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(30).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { skip, limit, page } = parsePagination(req.query, { defaultLimit: 10 });
    const filter = { buyerId: req.user.id };
    if (req.query.status) filter.status = req.query.status;

    const [orders, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Order.countDocuments(filter),
    ]);

    return sendSuccess(res, orders.map((order) => serializeOrder(order)), {
      meta: paginated([], total, page, limit).meta,
    });
  }),
);

buyerOrderRouter.get(
  '/:id',
  validate({ params: z.object({ id: objectIdSchema(z) }) }),
  asyncHandler(async (req, res) => {
    // Ownership is part of the query: buyers can only ever load their own orders.
    const order = await Order.findOne({ _id: req.params.id, buyerId: req.user.id }).lean();
    if (!order) throw ApiError.notFound('Order not found.', 'ORDER_NOT_FOUND');

    const payment = await Payment.findOne({ orderId: order._id }).lean();
    return sendSuccess(res, { order: serializeOrder(order), payment: serializePayment(payment) });
  }),
);

// ── Admin orders (monitoring only, no manual paid status) ─────────────
export const adminOrderRouter = Router();
adminOrderRouter.use(verifyToken, verifyAdmin);

adminOrderRouter.get(
  '/',
  validate({
    query: z.object({
      search: z.string().trim().max(100).optional(),
      status: z.enum(ORDER_STATUS_VALUES).optional(),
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
      filter.$or = [{ orderNumber: regex }, { buyerEmail: regex }, { buyerName: regex }];
    }

    const [orders, total] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Order.countDocuments(filter),
    ]);

    return sendSuccess(res, orders.map((order) => serializeOrder(order, { includeBuyer: true })), {
      meta: paginated([], total, page, limit).meta,
    });
  }),
);

adminOrderRouter.get(
  '/:id',
  validate({ params: z.object({ id: objectIdSchema(z) }) }),
  asyncHandler(async (req, res) => {
    const order = await Order.findById(req.params.id).lean();
    if (!order) throw ApiError.notFound('Order not found.', 'ORDER_NOT_FOUND');
    const payment = await Payment.findOne({ orderId: order._id }).lean();
    return sendSuccess(res, {
      order: serializeOrder(order, { includeBuyer: true }),
      payment: serializePayment(payment),
    });
  }),
);
