import { Router } from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';
import { asyncHandler } from '../../utils/asyncHandler.js';
import { ApiError } from '../../utils/ApiError.js';
import { sendCreated, sendSuccess } from '../../utils/response.js';
import { objectIdSchema, validate } from '../../middlewares/validate.js';
import { verifyAdmin, verifyBuyer, verifySeller, verifyToken } from '../../middlewares/auth.js';
import { writeLimiter } from '../../middlewares/rateLimit.js';
import { parsePagination, paginated } from '../../utils/pagination.js';
import { Review } from '../../models/Review.js';
import { Product } from '../../models/Product.js';
import { Order } from '../../models/Order.js';
import { ORDER_STATUS, PRODUCT_STATUS } from '../../config/constants.js';
import { publicReview } from '../../utils/serializers.js';
import { escapeRegex } from '../../utils/slugify.js';

/** Recomputes a product's rating from non-removed reviews using an aggregation. */
export const recalcProductRating = async (productId) => {
  const pid = new mongoose.Types.ObjectId(productId);
  const [stats] = await Review.aggregate([
    { $match: { productId: pid, isRemoved: false } },
    { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } },
  ]);
  await Product.updateOne(
    { _id: pid },
    {
      $set: {
        ratingAvg: stats ? Math.round(stats.avg * 100) / 100 : 0,
        ratingCount: stats?.count || 0,
      },
    },
  );
};

// ── Buyer reviews ─────────────────────────────────────────────────────
export const reviewRouter = Router();
reviewRouter.use(verifyToken);

const idParams = z.object({ id: objectIdSchema(z) });

const reviewBody = z.object({
  rating: z.number({ error: 'Rating is required' }).int('Rating must be a whole number').min(1, 'Rating must be between 1 and 5').max(5, 'Rating must be between 1 and 5'),
  comment: z.string().trim().min(3, 'Please write a short review').max(1200, 'Review must be 1200 characters or fewer'),
});

reviewRouter.get(
  '/mine',
  verifyBuyer,
  asyncHandler(async (req, res) => {
    const { skip, limit, page } = parsePagination(req.query, { defaultLimit: 10 });
    const filter = { buyerId: req.user.id, isRemoved: false };

    const [docs, total] = await Promise.all([
      Review.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Review.countDocuments(filter),
    ]);

    const productIds = [...new Set(docs.map((doc) => String(doc.productId)))];
    const products = await Product.find({ _id: { $in: productIds } })
      .select('name slug thumbnail status')
      .lean();
    const productMap = new Map(products.map((product) => [String(product._id), product]));

    const items = docs.map((doc) => {
      const product = productMap.get(String(doc.productId));
      return {
        ...publicReview(doc),
        product: product
          ? { id: String(product._id), name: product.name, slug: product.slug, thumbnail: product.thumbnail?.url || '', status: product.status }
          : { id: String(doc.productId), name: doc.productName, slug: doc.productSlug, thumbnail: '', status: 'archived' },
      };
    });

    return sendSuccess(res, items, { meta: paginated([], total, page, limit).meta });
  }),
);

/** Products the buyer has paid for but not reviewed yet. */
reviewRouter.get(
  '/eligible',
  verifyBuyer,
  asyncHandler(async (req, res) => {
    const [paidOrders, reviewed] = await Promise.all([
      Order.find({ buyerId: req.user.id, status: ORDER_STATUS.PAID })
        .sort({ paidAt: -1 })
        .select('items orderNumber paidAt')
        .lean(),
      Review.find({ buyerId: req.user.id }).select('productId').lean(),
    ]);

    const reviewedIds = new Set(reviewed.map((review) => String(review.productId)));
    const seen = new Set();
    const eligible = [];

    for (const order of paidOrders) {
      for (const item of order.items) {
        const productId = String(item.productId);
        if (seen.has(productId) || reviewedIds.has(productId)) continue;
        seen.add(productId);
        eligible.push({
          productId,
          name: item.name,
          slug: item.slug,
          thumbnail: item.thumbnail || '',
          orderId: String(order._id),
          orderNumber: order.orderNumber,
          paidAt: order.paidAt,
        });
      }
    }

    return sendSuccess(res, eligible);
  }),
);

const createReviewSchema = z.object({
  productId: objectIdSchema(z),
  ...reviewBody.shape,
});

reviewRouter.post(
  '/',
  verifyBuyer,
  writeLimiter,
  validate({ body: createReviewSchema }),
  asyncHandler(async (req, res) => {
    const { productId, rating, comment } = req.body;

    const product = await Product.findOne({ _id: productId, status: PRODUCT_STATUS.APPROVED })
      .select('name slug sellerId')
      .lean();
    if (!product) throw ApiError.notFound('Product not found or not available.', 'PRODUCT_NOT_FOUND');

    // Sellers can never review their own products (and only buyers reach this route).
    if (String(product.sellerId) === req.user.id) {
      throw ApiError.forbidden('You cannot review your own product.', 'OWN_PRODUCT_REVIEW');
    }

    // Verified purchase check: a paid order of this buyer must contain the product.
    const order = await Order.findOne({
      buyerId: req.user.id,
      status: ORDER_STATUS.PAID,
      'items.productId': product._id,
    })
      .sort({ paidAt: -1 })
      .select('_id')
      .lean();
    if (!order) {
      throw ApiError.forbidden('Only verified buyers who purchased this product can review it.', 'NOT_VERIFIED_PURCHASER');
    }

    const existing = await Review.findOne({ productId: product._id, buyerId: req.user.id }).select('_id').lean();
    if (existing) {
      throw ApiError.conflict('You have already reviewed this product. You can edit your existing review instead.', 'ALREADY_REVIEWED');
    }

    const review = await Review.create({
      productId: product._id,
      productName: product.name,
      productSlug: product.slug,
      sellerId: product.sellerId,
      buyerId: req.user.id,
      buyerName: req.user.name || 'PixelMart Buyer',
      buyerImage: req.user.image || null,
      orderId: order._id,
      rating,
      comment,
    });

    await recalcProductRating(product._id);
    return sendCreated(res, publicReview(review), { message: 'Thanks! Your review is now live.' });
  }),
);

reviewRouter.patch(
  '/:id',
  verifyBuyer,
  writeLimiter,
  validate({ params: idParams, body: reviewBody.partial().refine((data) => Object.keys(data).length > 0, 'Nothing to update') }),
  asyncHandler(async (req, res) => {
    const review = await Review.findOne({ _id: req.params.id, buyerId: req.user.id, isRemoved: false });
    if (!review) throw ApiError.notFound('Review not found.', 'REVIEW_NOT_FOUND');

    if (req.body.rating !== undefined) review.rating = req.body.rating;
    if (req.body.comment !== undefined) review.comment = req.body.comment;
    await review.save();

    await recalcProductRating(review.productId);
    return sendSuccess(res, publicReview(review), { message: 'Review updated.' });
  }),
);

reviewRouter.delete(
  '/:id',
  verifyBuyer,
  writeLimiter,
  validate({ params: idParams }),
  asyncHandler(async (req, res) => {
    const review = await Review.findOne({ _id: req.params.id, buyerId: req.user.id, isRemoved: false }).lean();
    if (!review) throw ApiError.notFound('Review not found.', 'REVIEW_NOT_FOUND');

    await Review.deleteOne({ _id: review._id });
    await recalcProductRating(review.productId);
    return sendSuccess(res, { id: String(review._id), deleted: true }, { message: 'Review deleted.' });
  }),
);

// ── Seller: read-only reviews for own products ────────────────────────
export const sellerReviewRouter = Router();
sellerReviewRouter.use(verifyToken, verifySeller);

sellerReviewRouter.get(
  '/',
  validate({
    query: z.object({
      productId: objectIdSchema(z).optional(),
      rating: z.coerce.number().int().min(1).max(5).optional(),
      page: z.coerce.number().int().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(50).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { skip, limit, page } = parsePagination(req.query, { defaultLimit: 10 });
    const filter = { sellerId: req.user.id, isRemoved: false };
    if (req.query.productId) filter.productId = req.query.productId;
    if (req.query.rating) filter.rating = req.query.rating;

    const [docs, total, productRows] = await Promise.all([
      Review.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Review.countDocuments(filter),
      Review.aggregate([
        { $match: { sellerId: new mongoose.Types.ObjectId(req.user.id), isRemoved: false } },
        { $group: { _id: '$productId', name: { $first: '$productName' }, slug: { $first: '$productSlug' }, count: { $sum: 1 }, avg: { $avg: '$rating' } } },
        { $sort: { count: -1 } },
      ]),
    ]);

    return sendSuccess(
      res,
      {
        items: docs.map(publicReview),
        products: productRows.map((row) => ({
          productId: String(row._id),
          name: row.name,
          slug: row.slug,
          count: row.count,
          avg: Math.round(row.avg * 100) / 100,
        })),
      },
      { meta: paginated([], total, page, limit).meta },
    );
  }),
);

// ── Admin: moderation ─────────────────────────────────────────────────
export const adminReviewRouter = Router();
adminReviewRouter.use(verifyToken, verifyAdmin);

adminReviewRouter.get(
  '/',
  validate({
    query: z.object({
      search: z.string().trim().max(80).optional(),
      rating: z.coerce.number().int().min(1).max(5).optional(),
      status: z.enum(['visible', 'removed']).optional(),
      page: z.coerce.number().int().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(50).optional(),
    }),
  }),
  asyncHandler(async (req, res) => {
    const { skip, limit, page } = parsePagination(req.query, { defaultLimit: 10 });
    const filter = {};
    if (req.query.rating) filter.rating = req.query.rating;
    if (req.query.status === 'removed') filter.isRemoved = true;
    if (req.query.status === 'visible') filter.isRemoved = false;
    if (req.query.search) {
      const regex = new RegExp(escapeRegex(req.query.search), 'i');
      filter.$or = [{ productName: regex }, { buyerName: regex }, { comment: regex }];
    }

    const [docs, total] = await Promise.all([
      Review.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
      Review.countDocuments(filter),
    ]);

    return sendSuccess(res, docs.map(publicReview), { meta: paginated([], total, page, limit).meta });
  }),
);

adminReviewRouter.delete(
  '/:id',
  writeLimiter,
  validate({
    params: idParams,
    body: z.object({
      reason: z.string().trim().min(3, 'A moderation reason is required (at least 3 characters)').max(300, 'Reason is too long'),
    }),
  }),
  asyncHandler(async (req, res) => {
    const review = await Review.findById(req.params.id);
    if (!review) throw ApiError.notFound('Review not found.', 'REVIEW_NOT_FOUND');
    if (review.isRemoved) throw ApiError.conflict('This review has already been removed.', 'REVIEW_ALREADY_REMOVED');

    review.isRemoved = true;
    review.removalReason = req.body.reason;
    review.removedAt = new Date();
    review.removedBy = req.user.id;
    await review.save();

    await recalcProductRating(review.productId);
    return sendSuccess(res, publicReview(review), { message: 'Review removed from the marketplace.' });
  }),
);
