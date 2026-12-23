import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { sendSuccess } from '../../utils/response.js';
import { objectIdSchema, validate } from '../../middlewares/validate.js';
import { verifyAdmin, verifyBuyer, verifyToken } from '../../middlewares/auth.js';
import { checkoutLimiter } from '../../middlewares/rateLimit.js';
import { parsePagination, paginated } from '../../utils/pagination.js';
import { Payment } from '../../models/Payment.js';
import { PAYMENT_STATUS_VALUES } from '../../config/constants.js';
import { serializePayment } from '../../utils/serializers.js';
import { escapeRegex } from '../../utils/slugify.js';
import { env, features } from '../../config/env.js';
import { stripe } from '../../config/stripe.js';
import { cancelPayment, handleStripeEvent, verifyPayment } from '../orders/orders.service.js';

// ── Buyer payment verification ────────────────────────────────────────
export const paymentRouter = Router();

const sessionSchema = z.object({ sessionId: z.string().trim().min(10, 'Missing payment session').max(200) });

paymentRouter.post(
  '/verify',
  verifyToken,
  verifyBuyer,
  checkoutLimiter,
  validate({ body: sessionSchema }),
  asyncHandler(async (req, res) => {
    const result = await verifyPayment(req.user, req.body);
    return sendSuccess(res, result);
  }),
);

paymentRouter.post(
  '/cancel',
  verifyToken,
  verifyBuyer,
  checkoutLimiter,
  validate({ body: sessionSchema }),
  asyncHandler(async (req, res) => {
    const result = await cancelPayment(req.user, req.body);
    return sendSuccess(res, result);
  }),
);

/**
 * Stripe webhook. Mounted in app.js BEFORE express.json() with express.raw(),
 * because signature verification needs the untouched request body.
 */
export const stripeWebhookHandler = async (req, res) => {
  if (!features.stripe || !features.stripeWebhook) {
    return res.status(503).json({ success: false, message: 'Webhook is not configured.', code: 'WEBHOOK_NOT_CONFIGURED' });
  }

  const signature = req.headers['stripe-signature'];
  if (!signature) {
    return res.status(400).json({ success: false, message: 'Missing Stripe signature.', code: 'MISSING_SIGNATURE' });
  }

  let event;
  try {
    event = stripe.webhooks.constructEvent(req.body, signature, env.STRIPE_WEBHOOK_SECRET);
  } catch (error) {
    console.warn('[stripe] webhook signature verification failed:', error?.message);
    return res.status(400).json({ success: false, message: 'Invalid Stripe signature.', code: 'INVALID_SIGNATURE' });
  }

  try {
    await handleStripeEvent(event);
  } catch (error) {
    console.error('[stripe] webhook handling failed:', error);
    return res.status(500).json({ success: false, message: 'Webhook processing failed.', code: 'WEBHOOK_FAILED' });
  }

  return res.status(200).json({ received: true });
};

// ── Admin payments (audit view, sanitized data only) ──────────────────
export const adminPaymentRouter = Router();
adminPaymentRouter.use(verifyToken, verifyAdmin);

adminPaymentRouter.get(
  '/',
  validate({
    query: z.object({
      search: z.string().trim().max(100).optional(),
      status: z.enum(PAYMENT_STATUS_VALUES).optional(),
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
      filter.$or = [{ transactionId: regex }, { orderNumber: regex }];
    }

    const [payments, total] = await Promise.all([
      Payment.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Payment.countDocuments(filter),
    ]);

    return sendSuccess(res, payments.map(serializePayment), { meta: paginated([], total, page, limit).meta });
  }),
);

adminPaymentRouter.get(
  '/:id',
  validate({ params: z.object({ id: objectIdSchema(z) }) }),
  asyncHandler(async (req, res) => {
    const payment = await Payment.findById(req.params.id).lean();
    if (!payment) throw ApiError.notFound('Payment not found.', 'PAYMENT_NOT_FOUND');
    return sendSuccess(res, serializePayment(payment));
  }),
);
