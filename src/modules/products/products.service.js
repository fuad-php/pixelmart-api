import { Product } from '../../models/Product.js';
import { User } from '../../models/User.js';
import { Order } from '../../models/Order.js';
import { Review } from '../../models/Review.js';
import { PRODUCT_STATUS, SORT_OPTIONS } from '../../config/constants.js';
import { publicProduct, publicReview, publicUser, round2 } from '../../utils/serializers.js';
import { ApiError } from '../../utils/ApiError.js';

const SORT_MAP = {
  [SORT_OPTIONS.NEWEST]: { createdAt: -1, _id: -1 },
  [SORT_OPTIONS.PRICE_ASC]: { effectivePrice: 1, createdAt: -1 },
  [SORT_OPTIONS.PRICE_DESC]: { effectivePrice: -1, createdAt: -1 },
  [SORT_OPTIONS.BEST_SELLING]: { totalSales: -1, ratingAvg: -1, createdAt: -1 },
  [SORT_OPTIONS.TOP_RATED]: { ratingAvg: -1, ratingCount: -1, createdAt: -1 },
};

/**
 * Builds the MongoDB filter for the public catalog (Challenge 1).
 * Only approved products can ever match.
 */
export const buildProductFilter = ({ q, category, minPrice, maxPrice, rating, fileType }) => {
  const filter = { status: PRODUCT_STATUS.APPROVED };

  if (q) filter.$text = { $search: q };
  if (category) filter.categorySlug = category;

  if (minPrice !== undefined || maxPrice !== undefined) {
    filter.effectivePrice = {};
    if (minPrice !== undefined) filter.effectivePrice.$gte = minPrice;
    if (maxPrice !== undefined) filter.effectivePrice.$lte = maxPrice;
  }

  if (rating !== undefined) filter.ratingAvg = { $gte: rating };
  if (fileType) filter.fileType = fileType;

  return filter;
};

export const listPublicProducts = async (query, { skip, limit }) => {
  const filter = buildProductFilter(query);
  const sort = SORT_MAP[query.sort] || SORT_MAP[SORT_OPTIONS.NEWEST];

  const [docs, total] = await Promise.all([
    Product.find(filter).sort(sort).skip(skip).limit(limit).lean(),
    Product.countDocuments(filter),
  ]);

  return { items: docs.map(publicProduct), total };
};

export const getProductBySlug = async (slug, userId = null) => {
  const product = await Product.findOne({ slug, status: PRODUCT_STATUS.APPROVED }).lean();
  if (!product) throw ApiError.notFound('This product is not available.', 'PRODUCT_NOT_FOUND');

  const [sellerDoc, relatedDocs, purchased, publishedCount] = await Promise.all([
    User.findById(product.sellerId).select('name image bio store verification createdAt').lean(),
    Product.find({
      status: PRODUCT_STATUS.APPROVED,
      categorySlug: product.categorySlug,
      _id: { $ne: product._id },
    })
      .sort({ totalSales: -1, ratingAvg: -1 })
      .limit(4)
      .lean(),
    userId ? Order.exists({ buyerId: userId, status: 'paid', 'items.productId': product._id }) : Promise.resolve(null),
    Product.countDocuments({ sellerId: product.sellerId, status: PRODUCT_STATUS.APPROVED }),
  ]);

  const seller = sellerDoc
    ? {
        id: String(sellerDoc._id),
        name: sellerDoc.store?.name || sellerDoc.name || 'PixelMart Creator',
        ownerName: sellerDoc.name || '',
        image: sellerDoc.image || null,
        bio: sellerDoc.store?.description || sellerDoc.bio || '',
        verified: sellerDoc.verification?.status === 'approved',
        publishedCount,
        joinedAt: sellerDoc.createdAt,
      }
    : { id: String(product.sellerId), name: product.sellerStoreName || product.sellerName || 'PixelMart Creator', verified: false, publishedCount: 0 };

  return {
    product: publicProduct(product),
    seller,
    related: relatedDocs.map(publicProduct),
    purchased: Boolean(purchased),
  };
};

export const getProductReviews = async (product, { skip, limit }) => {
  const match = { productId: product._id, isRemoved: false };

  const [docs, total, breakdown] = await Promise.all([
    Review.find(match).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(),
    Review.countDocuments(match),
    Review.aggregate([{ $match: match }, { $group: { _id: '$rating', count: { $sum: 1 } } }]),
  ]);

  const distribution = { 5: 0, 4: 0, 3: 0, 2: 0, 1: 0 };
  for (const row of breakdown) distribution[row._id] = row.count;
  const ratingSum = Object.entries(distribution).reduce((acc, [star, count]) => acc + Number(star) * count, 0);

  return {
    items: docs.map(publicReview),
    total,
    summary: {
      average: total > 0 ? round2(ratingSum / total) : 0,
      count: total,
      distribution,
    },
  };
};

export const getFeaturedCreators = async (limit = 4) => {
  const rows = await Product.aggregate([
    { $match: { status: PRODUCT_STATUS.APPROVED } },
    {
      $group: {
        _id: '$sellerId',
        publishedCount: { $sum: 1 },
        totalSales: { $sum: '$totalSales' },
        avgRating: { $avg: '$ratingAvg' },
      },
    },
    { $sort: { publishedCount: -1, totalSales: -1 } },
    { $limit: limit },
    { $lookup: { from: 'user', localField: '_id', foreignField: '_id', as: 'user' } },
    { $unwind: { path: '$user', preserveNullAndEmptyArrays: true } },
  ]);

  return rows
    .filter((row) => row.user)
    .map((row) => ({
      ...publicUser({ ...row.user, _id: row._id }),
      publishedCount: row.publishedCount,
      totalSales: row.totalSales,
      avgRating: round2(row.avgRating),
    }));
};

export const getCreatorProfile = async (id, { skip, limit }) => {
  const user = await User.findById(id).select('name image bio role store verification createdAt').lean();
  if (!user) throw ApiError.notFound('Creator not found.', 'CREATOR_NOT_FOUND');

  const filter = { sellerId: id, status: PRODUCT_STATUS.APPROVED };
  const [docs, total] = await Promise.all([
    Product.find(filter).sort({ totalSales: -1, createdAt: -1 }).skip(skip).limit(limit).lean(),
    Product.countDocuments(filter),
  ]);

  return {
    creator: {
      ...publicUser(user),
      description: user.store?.description || user.bio || '',
      publishedCount: total,
      joinedAt: user.createdAt,
    },
    items: docs.map(publicProduct),
    total,
  };
};

export const getHomePayload = async () => {
  const approved = { status: PRODUCT_STATUS.APPROVED };

  const [featured, trending, recent, creators, reviews, approvedCount, sellerIds] = await Promise.all([
    Product.find(approved).sort({ ratingAvg: -1, ratingCount: -1, totalSales: -1 }).limit(6).lean(),
    Product.find(approved).sort({ totalSales: -1, ratingAvg: -1 }).limit(4).lean(),
    Product.find(approved).sort({ createdAt: -1 }).limit(4).lean(),
    getFeaturedCreators(4),
    Review.find({ isRemoved: false }).sort({ createdAt: -1 }).limit(6).lean(),
    Product.countDocuments(approved),
    Product.distinct('sellerId', approved),
  ]);

  return {
    featured: featured.map(publicProduct),
    trending: trending.map(publicProduct),
    recentlyAdded: recent.map(publicProduct),
    creators,
    reviews: reviews.map(publicReview),
    stats: {
      approvedProducts: approvedCount,
      creators: sellerIds.length,
    },
  };
};
