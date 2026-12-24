import mongoose from 'mongoose';
import { Product } from '../../models/Product.js';
import { Order } from '../../models/Order.js';
import { Payment } from '../../models/Payment.js';
import { ApiError } from '../../utils/ApiError.js';
import { generateOrderNumber } from '../../utils/slugify.js';
import { env } from '../../config/env.js';
import { requireStripe } from '../../config/stripe.js';
import { ORDER_STATUS, PAYMENT_STATUS, PRODUCT_STATUS } from '../../config/constants.js';
import { serializeOrder, serializePayment } from '../../utils/serializers.js';
import { validateCouponForUser, incrementCouponUsage } from '../coupons/coupons.service.js';

/**
 * Loads purchasable products from the database and prices them server-side.
 * Client-supplied prices are never accepted.
 */
export const loadCart = async (user, productIds = []) => {
  const uniqueIds = [...new Set(productIds.map(String))].filter((id) => mongoose.isValidObjectId(id));
  if (uniqueIds.length === 0) {
    throw ApiError.badRequest('Your cart is empty.', 'EMPTY_CART');
  }

  const products = await Product.find({ _id: { $in: uniqueIds }, status: PRODUCT_STATUS.APPROVED }).lean();

  const ownedOrders = await Order.find({
    buyerId: user.id,
    status: ORDER_STATUS.PAID,
    'items.productId': { $in: uniqueIds },
  })
    .select('items.productId')
    .lean();

  const ownedIds = new Set(ownedOrders.flatMap((order) => order.items.map((item) => String(item.productId))));

  const items = products
    .filter((product) => !ownedIds.has(String(product._id)))
    .map((product) => ({
      productId: product._id,
      name: product.name,
      slug: product.slug,
      thumbnail: product.thumbnail?.url || '',
      categorySlug: product.categorySlug,
      sellerId: product.sellerId,
      sellerName: product.sellerStoreName || product.sellerName || 'PixelMart Creator',
      regularPrice: product.price,
      unitPrice: product.effectivePrice,
      quantity: 1,
      lineTotal: product.effectivePrice,
    }));

  return { items, alreadyOwned: [...ownedIds] };
};

/** Distributes an order-level coupon discount across items proportionally (integer cents). */
export const allocateDiscount = (items, discountAmount) => {
  if (!discountAmount || discountAmount <= 0) return items;
  const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
  if (subtotal <= 0) return items;

  let remaining = Math.min(discountAmount, subtotal);
  items.forEach((item, index) => {
    if (remaining <= 0) return;
    if (index === items.length - 1) {
      const share = Math.min(item.lineTotal, remaining);
      item.lineTotal -= share;
      remaining -= share;
    } else {
      const share = Math.min(item.lineTotal, Math.round((item.lineTotal / subtotal) * discountAmount), remaining);
      item.lineTotal -= share;
      remaining -= share;
    }
  });
  return items;
};

const buildGatewayRef = (session, via) => {
  const pi = session?.payment_intent && typeof session.payment_intent === 'object' ? session.payment_intent : null;
  const charge = pi?.latest_charge && typeof pi.latest_charge === 'object' ? pi.latest_charge : null;
  const card = charge?.payment_method_details?.card || null;
  return {
    sessionId: session?.id || '',
    paymentIntentId: pi?.id || (typeof session?.payment_intent === 'string' ? session.payment_intent : ''),
    receiptUrl: charge?.receipt_url || '',
    paymentMethodType: charge?.payment_method_details?.type || (pi ? 'card' : ''),
    cardBrand: card?.brand || '',
    cardLast4: card?.last4 || '',
    livemode: Boolean(session?.livemode),
    verifiedVia: via === 'webhook' ? 'webhook' : via === 'verify' ? 'verify' : 'none',
  };
};

/**
 * Idempotent order finalization. Safe to call repeatedly (verify/webhook races and
 * Stripe webhook retries): the order transition happens once, the payment update is
 * a set, product sales are claimed per order, and coupon usage is deduped per buyer.
 */
export const finalizeOrder = async (orderId, { session = null, via = 'verify' } = {}) => {
  const now = new Date();
  const sessionId = session?.id || null;
  const paymentIntentId =
    typeof session?.payment_intent === 'string' ? session.payment_intent : session?.payment_intent?.id || null;

  let order = await Order.findOneAndUpdate(
    { _id: orderId, status: { $in: [ORDER_STATUS.PENDING, ORDER_STATUS.CANCELLED, ORDER_STATUS.FAILED] } },
    {
      $set: {
        status: ORDER_STATUS.PAID,
        paidAt: now,
        failureReason: '',
        ...(sessionId ? { stripeSessionId: sessionId } : {}),
        ...(paymentIntentId ? { paymentIntentId } : {}),
      },
    },
    { new: true },
  );

  if (!order) {
    // Already finalized (verify + webhook race, or a retried webhook). Re-read the paid
    // order and still apply any idempotent side effects that a previous call may have missed.
    order = await Order.findOne({ _id: orderId, status: ORDER_STATUS.PAID });
    if (!order) return Order.findById(orderId).lean();
  }

  const paymentSet = { status: PAYMENT_STATUS.PAID, validationDate: now };
  if (session || via === 'free') {
    const gatewayRef = buildGatewayRef(session, via);
    for (const [key, value] of Object.entries(gatewayRef)) {
      if (value === '' || value === false) continue;
      paymentSet[`gatewayRef.${key}`] = value;
    }
    paymentSet.transactionId = paymentIntentId || sessionId || `free_${order._id}`;
  } else if (order.paymentIntentId || order.stripeSessionId) {
    paymentSet.transactionId = order.paymentIntentId || order.stripeSessionId;
  }
  await Payment.updateOne({ orderId: order._id }, { $set: paymentSet });

  if (order.items.length > 0) {
    // Claim the one-time sales counter update so retries never double-increment it.
    const claimed = await Order.findOneAndUpdate(
      { _id: order._id, salesAppliedAt: null },
      { $set: { salesAppliedAt: now } },
      { new: true },
    );
    if (claimed) {
      try {
        await Product.bulkWrite(
          order.items.map((item) => ({
            updateOne: { filter: { _id: item.productId }, update: { $inc: { totalSales: item.quantity } } },
          })),
        );
      } catch (error) {
        // Release the claim so the webhook retry / verify retry applies the increment.
        await Order.updateOne({ _id: order._id }, { $set: { salesAppliedAt: null } });
        throw error;
      }
    }
  }

  if (order.coupon?.code) {
    // incrementCouponUsage is idempotent per buyer, so webhook/verify retries are safe.
    await incrementCouponUsage(order.coupon.code, order.buyerId);
  }

  return order;
};

/** Marks a still-pending order as cancelled. Paid orders are never touched. */
export const cancelOrder = async (orderId) => {
  const order = await Order.findOneAndUpdate(
    { _id: orderId, status: ORDER_STATUS.PENDING },
    { $set: { status: ORDER_STATUS.CANCELLED } },
    { new: true },
  );
  if (!order) return Order.findById(orderId);

  await Payment.updateOne(
    { orderId: order._id, status: { $ne: PAYMENT_STATUS.PAID } },
    { $set: { status: PAYMENT_STATUS.CANCELLED } },
  );
  return order;
};

const markOrderFailed = async (orderId, reason) => {
  await Order.updateOne(
    { _id: orderId, status: ORDER_STATUS.PENDING },
    { $set: { status: ORDER_STATUS.FAILED, failureReason: reason } },
  );
  await Payment.updateOne(
    { orderId, status: PAYMENT_STATUS.PENDING },
    { $set: { status: PAYMENT_STATUS.FAILED } },
  );
};

/**
 * Before a new checkout starts, closes or reconciles any earlier pending checkout for the
 * same buyer that overlaps these products. Prevents two payable sessions for the same items
 * (double charge) and finalizes a previous session if Stripe already captured it.
 */
const reconcilePendingCheckouts = async (buyerId, productIds) => {
  const validIds = [...new Set(productIds.map(String))].filter((id) => mongoose.isValidObjectId(id));
  if (validIds.length === 0) return;

  const pending = await Order.find({
    buyerId,
    status: ORDER_STATUS.PENDING,
    stripeSessionId: { $nin: [null, ''] },
    'items.productId': { $in: validIds },
  }).lean();
  if (pending.length === 0) return;

  const stripe = requireStripe();
  for (const existing of pending) {
    let session;
    try {
      session = await stripe.checkout.sessions.retrieve(existing.stripeSessionId);
    } catch (error) {
      if (error?.code === 'resource_missing' || error?.statusCode === 404) {
        await cancelOrder(existing._id);
        continue;
      }
      console.warn('[stripe] could not reconcile previous checkout session:', error?.message);
      throw new ApiError(502, 'Could not check your previous checkout with Stripe. Please try again.', 'PAYMENT_VERIFY_FAILED');
    }

    if (session.payment_status === 'paid') {
      await finalizeOrder(existing._id, { session, via: 'verify' });
      continue;
    }
    if (session.status === 'complete') {
      // Async payment methods keep the session complete while the payment is settling.
      throw ApiError.conflict(
        'A payment for these products is still processing. Please wait for it to finish before starting a new checkout.',
        'PAYMENT_PROCESSING',
      );
    }

    await cancelOrder(existing._id);
    if (session.status === 'open') {
      try {
        await stripe.checkout.sessions.expire(existing.stripeSessionId);
      } catch (error) {
        console.warn('[stripe] could not expire superseded checkout session:', error?.message);
      }
    }
  }
};

/** Creates a pending order + Stripe Checkout Session. Returns the hosted checkout URL. */
export const createCheckout = async (user, { productIds, couponCode }) => {
  await reconcilePendingCheckouts(user.id, productIds);
  const { items } = await loadCart(user, productIds);

  if (items.length === 0) {
    throw ApiError.conflict(
      'You already own all of the selected products. Open your library to download them.',
      'ALREADY_OWNED',
    );
  }

  const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);

  let coupon = null;
  if (couponCode) {
    coupon = await validateCouponForUser(couponCode, subtotal, user.id);
  }

  const discount = coupon?.discountAmount || 0;
  allocateDiscount(items, discount);
  const total = items.reduce((sum, item) => sum + item.lineTotal, 0);

  if (total > 0 && total < 50) {
    throw ApiError.badRequest('Order total is too small for card processing.', 'TOTAL_TOO_SMALL');
  }

  // Resolve Stripe before writing anything so a missing key can't leave an orphan pending order.
  const stripe = total > 0 ? requireStripe() : null;

  const order = await Order.create({
    orderNumber: generateOrderNumber(),
    buyerId: user.id,
    buyerName: user.name || '',
    buyerEmail: user.email || '',
    items,
    coupon,
    subtotal,
    discount,
    total,
    currency: 'usd',
    status: ORDER_STATUS.PENDING,
  });

  await Payment.create({
    orderId: order._id,
    orderNumber: order.orderNumber,
    buyerId: user.id,
    buyerName: user.name || '',
    buyerEmail: user.email || '',
    amount: total,
    currency: 'usd',
    status: PAYMENT_STATUS.PENDING,
  });

  // Fully discounted orders skip the gateway entirely.
  if (total === 0) {
    await finalizeOrder(order._id, { via: 'free' });
    return {
      url: `${env.clientOrigin}/payment/success?order_id=${order._id}`,
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      free: true,
    };
  }

  const clientUrl = env.clientOrigin;

  let session;
  try {
    session = await stripe.checkout.sessions.create({
      mode: 'payment',
      // Managed Payments is enabled by default on some Stripe accounts and then requires a
      // product tax code on every price_data line item. PixelMart does not collect tax, so
      // the session explicitly opts out and stays on standard Checkout.
      managed_payments: { enabled: false },
      customer_email: user.email || undefined,
      client_reference_id: String(order._id),
      line_items: items
        .filter((item) => item.lineTotal > 0)
        .map((item) => ({
          quantity: 1,
          price_data: {
            currency: 'usd',
            unit_amount: item.lineTotal,
            product_data: {
              name: item.name.slice(0, 120),
              description: `Digital download · ${item.sellerName}`.slice(0, 240),
            },
          },
        })),
      metadata: { orderId: String(order._id), orderNumber: order.orderNumber, buyerId: String(user.id) },
      payment_intent_data: {
        metadata: { orderId: String(order._id), orderNumber: order.orderNumber, buyerId: String(user.id) },
      },
      success_url: `${clientUrl}/payment/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${clientUrl}/payment/cancelled?session_id={CHECKOUT_SESSION_ID}`,
      expires_at: Math.floor(Date.now() / 1000) + 35 * 60,
    });
  } catch (error) {
    console.error('[stripe] checkout session creation failed:', error?.message);
    await markOrderFailed(order._id, 'Could not start the payment session.');
    throw new ApiError(502, 'Could not start the payment session. Please try again in a moment.', 'PAYMENT_INIT_FAILED');
  }

  await Order.updateOne({ _id: order._id }, { $set: { stripeSessionId: session.id } });
  await Payment.updateOne({ orderId: order._id }, { $set: { 'gatewayRef.sessionId': session.id } });

  return { url: session.url, orderId: String(order._id), orderNumber: order.orderNumber, free: false };
};

const retrieveSession = async (stripe, sessionId) => {
  try {
    return await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ['payment_intent', 'payment_intent.latest_charge'],
    });
  } catch (error) {
    if (error?.code === 'resource_missing' || error?.statusCode === 404) {
      throw ApiError.notFound('Payment session not found.', 'SESSION_NOT_FOUND');
    }
    // Retry without expansion if the account's API version rejects the expand path.
    try {
      return await stripe.checkout.sessions.retrieve(sessionId, { expand: ['payment_intent'] });
    } catch (retryError) {
      console.error('[stripe] session retrieve failed:', retryError?.message);
      throw new ApiError(502, 'Could not verify the payment with Stripe. Please try again.', 'PAYMENT_VERIFY_FAILED');
    }
  }
};

const paymentResult = async (status, order) => {
  const payment = await Payment.findOne({ orderId: order._id }).lean();
  return { status, order: serializeOrder(order), payment: serializePayment(payment) };
};

/** Called by the success page. Verifies the session with Stripe and finalizes the order. */
export const verifyPayment = async (user, { sessionId }) => {
  const order = await Order.findOne({ stripeSessionId: sessionId, buyerId: user.id });
  if (!order) throw ApiError.notFound('Order not found for this payment session.', 'ORDER_NOT_FOUND');

  if (order.status === ORDER_STATUS.PAID) {
    // Idempotent: finish any side effects if an earlier finalize failed partway through.
    const paid = await finalizeOrder(order._id, { via: 'verify' });
    return paymentResult('paid', paid);
  }

  const stripe = requireStripe();
  const session = await retrieveSession(stripe, sessionId);

  // The session must belong to this order and buyer.
  if (session.metadata?.orderId && session.metadata.orderId !== String(order._id)) {
    throw ApiError.forbidden('This payment session does not belong to your order.', 'SESSION_MISMATCH');
  }

  if (session.payment_status === 'paid') {
    const paid = await finalizeOrder(order._id, { session, via: 'verify' });
    return paymentResult('paid', paid);
  }

  if (session.status === 'expired') {
    const cancelled = await cancelOrder(order._id);
    return paymentResult(cancelled.status, cancelled);
  }

  return paymentResult(order.status, order);
};

/** Called by the cancelled page. Finalizes if already paid, otherwise cancels the pending order. */
export const cancelPayment = async (user, { sessionId }) => {
  const order = await Order.findOne({ stripeSessionId: sessionId, buyerId: user.id });
  if (!order) throw ApiError.notFound('Order not found for this payment session.', 'ORDER_NOT_FOUND');

  if (order.status === ORDER_STATUS.PAID) {
    return paymentResult('paid', order);
  }

  const stripe = requireStripe();
  const session = await retrieveSession(stripe, sessionId);

  // Payment may have completed before the cancel redirect arrived — never report "no charge".
  if (session.payment_status === 'paid') {
    const paid = await finalizeOrder(order._id, { session, via: 'verify' });
    return paymentResult('paid', paid);
  }

  // Async payment methods (e.g. bank debits) settle after the session completes.
  if (session.status === 'complete') {
    return paymentResult(order.status, order);
  }

  const updated = await cancelOrder(order._id);
  if (session.status === 'open') {
    try {
      await stripe.checkout.sessions.expire(sessionId);
    } catch (error) {
      console.warn('[stripe] could not expire checkout session:', error?.message);
    }
  }
  return paymentResult(updated.status, updated);
};

/** Processes a verified Stripe webhook event. Safe to call multiple times. */
export const handleStripeEvent = async (event) => {
  const session = event?.data?.object;
  const orderId = session?.metadata?.orderId;
  if (!orderId || !mongoose.isValidObjectId(orderId)) return;

  switch (event.type) {
    case 'checkout.session.completed':
      if (session.payment_status === 'paid') {
        await finalizeOrder(orderId, { session, via: 'webhook' });
      }
      break;
    case 'checkout.session.async_payment_succeeded':
      await finalizeOrder(orderId, { session, via: 'webhook' });
      break;
    case 'checkout.session.async_payment_failed':
      await markOrderFailed(orderId, 'Payment failed at the gateway.');
      break;
    case 'checkout.session.expired':
      await cancelOrder(orderId);
      break;
    default:
      break;
  }
};
