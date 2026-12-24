import { ApiError } from '../../utils/ApiError.js';
import { getPlatformConfig, mutatePlatform } from '../platform/platform.service.js';

export const normalizeCode = (code) => String(code || '').trim().toUpperCase();

export const findCoupon = (coupons = [], code) =>
  coupons.find((coupon) => normalizeCode(coupon.code) === normalizeCode(code)) || null;

export const formatUsd = (cents) => `$${((Number(cents) || 0) / 100).toFixed(2)}`;

/** Validates a coupon against the current order subtotal and buyer. Throws ApiError on failure. */
export const evaluateCoupon = (coupon, subtotal, userId = null) => {
  if (!coupon) throw ApiError.badRequest('This coupon code is not valid.', 'COUPON_INVALID');
  if (coupon.active === false) throw ApiError.badRequest('This coupon is no longer active.', 'COUPON_INACTIVE');
  if (coupon.expiresAt && new Date(coupon.expiresAt).getTime() < Date.now()) {
    throw ApiError.badRequest('This coupon has expired.', 'COUPON_EXPIRED');
  }
  if (coupon.maxUses !== null && coupon.maxUses !== undefined && (coupon.usedCount || 0) >= coupon.maxUses) {
    throw ApiError.badRequest('This coupon has reached its usage limit.', 'COUPON_EXHAUSTED');
  }
  if (userId && Array.isArray(coupon.usedBy) && coupon.usedBy.includes(String(userId))) {
    throw ApiError.badRequest('You have already used this coupon.', 'COUPON_ALREADY_USED');
  }
  if (coupon.minOrder && subtotal < coupon.minOrder) {
    throw ApiError.badRequest(
      `This coupon requires a minimum order of ${formatUsd(coupon.minOrder)}.`,
      'COUPON_MIN_ORDER',
    );
  }

  let discountAmount =
    coupon.type === 'percent' ? Math.round((subtotal * coupon.value) / 100) : Math.round(coupon.value);
  discountAmount = Math.max(0, Math.min(discountAmount, subtotal));

  return {
    code: normalizeCode(coupon.code),
    type: coupon.type,
    value: coupon.value,
    discountAmount,
  };
};

export const validateCouponForUser = async (code, subtotal, userId) => {
  const { coupons } = await getPlatformConfig();
  return evaluateCoupon(findCoupon(coupons, code), subtotal, userId);
};

/** Increments usage exactly once per buyer; called only after an order is finalized as paid. */
export const incrementCouponUsage = async (code, userId) => {
  await mutatePlatform((platform) => {
    const coupon = findCoupon(platform.coupons, code);
    if (!coupon) return;
    const usedBy = Array.isArray(coupon.usedBy) ? coupon.usedBy : [];
    const buyerId = String(userId);
    // Idempotent per buyer: a webhook/verify retry or duplicate finalize must not count twice.
    if (usedBy.includes(buyerId)) return;
    usedBy.push(buyerId);
    coupon.usedBy = usedBy;
    coupon.usedCount = (coupon.usedCount || 0) + 1;
  });
};

export const couponShape = (coupon) => {
  const now = Date.now();
  const expired = Boolean(coupon.expiresAt && new Date(coupon.expiresAt).getTime() < now);
  const exhausted = coupon.maxUses !== null && coupon.maxUses !== undefined && (coupon.usedCount || 0) >= coupon.maxUses;
  return {
    id: String(coupon._id),
    code: coupon.code,
    type: coupon.type,
    value: coupon.value,
    minOrder: coupon.minOrder || 0,
    maxUses: coupon.maxUses ?? null,
    usedCount: coupon.usedCount || 0,
    expiresAt: coupon.expiresAt,
    active: coupon.active !== false,
    expired,
    exhausted,
    usable: coupon.active !== false && !expired && !exhausted,
  };
};
