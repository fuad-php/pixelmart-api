import mongoose from 'mongoose';
import { User } from '../../models/User.js';
import { Product } from '../../models/Product.js';
import { Order } from '../../models/Order.js';
import { Review } from '../../models/Review.js';
import { env } from '../../config/env.js';
import { ORDER_STATUS, PRODUCT_STATUS } from '../../config/constants.js';
import { round2, serializeOrder } from '../../utils/serializers.js';

const commissionRate = () => env.PLATFORM_COMMISSION_RATE;

export const monthKeys = (count = 12) => {
  const keys = [];
  const now = new Date();
  for (let i = count - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    keys.push(`${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`);
  }
  return keys;
};

const monthLabel = (key) => {
  const [year, month] = key.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
};

/** Expands sparse monthly aggregation rows into a dense 12-month series for charts. */
const fillMonths = (rows, keys, shape) => {
  const map = new Map(rows.map((row) => [row._id, row]));
  return keys.map((key) => ({ month: key, label: monthLabel(key), ...shape(map.get(key) || {}) }));
};

// ── Buyer overview ────────────────────────────────────────────────────
export const getBuyerOverview = async (userId) => {
  const buyerId = new mongoose.Types.ObjectId(userId);

  const [orderStats, recentOrders, reviewCount, user, paidOrders] = await Promise.all([
    Order.aggregate([
      { $match: { buyerId, status: ORDER_STATUS.PAID } },
      {
        $group: {
          _id: null,
          orders: { $sum: 1 },
          spent: { $sum: '$total' },
          items: { $sum: { $size: '$items' } },
        },
      },
    ]),
    Order.find({ buyerId, status: ORDER_STATUS.PAID }).sort({ paidAt: -1 }).limit(5).lean(),
    Review.countDocuments({ buyerId, isRemoved: false }),
    User.findById(buyerId).select('downloads').lean(),
    Order.find({ buyerId, status: ORDER_STATUS.PAID })
      .sort({ paidAt: -1 })
      .select('items paidAt orderNumber')
      .lean(),
  ]);

  const stats = orderStats[0] || { orders: 0, spent: 0, items: 0 };

  // Build the buyer's library: unique purchased products + update notices + access info.
  const purchaseMap = new Map();
  for (const order of paidOrders) {
    for (const item of order.items) {
      const id = String(item.productId);
      const existing = purchaseMap.get(id);
      if (!existing) {
        purchaseMap.set(id, {
          productId: id,
          name: item.name,
          slug: item.slug,
          thumbnail: item.thumbnail || '',
          categorySlug: item.categorySlug || '',
          purchasedAt: order.paidAt || order.createdAt,
          orderNumber: order.orderNumber,
        });
      }
    }
  }

  const productIds = [...purchaseMap.keys()].filter((id) => mongoose.isValidObjectId(id));
  const products = await Product.find({ _id: { $in: productIds } })
    .select('name slug thumbnail updates status fileType fileSize')
    .lean();
  const productMap = new Map(products.map((product) => [String(product._id), product]));
  const accessMap = new Map((user?.downloads || []).map((entry) => [String(entry.productId), entry]));

  const library = [...purchaseMap.values()].map((entry) => {
    const product = productMap.get(entry.productId);
    const access = accessMap.get(entry.productId);
    const purchasedAt = new Date(entry.purchasedAt).getTime();
    const updates = (product?.updates || []).map((update) => ({
      id: String(update._id),
      version: update.version,
      title: update.title,
      notes: update.notes,
      createdAt: update.createdAt,
      isNew: new Date(update.createdAt).getTime() > purchasedAt,
    }));
    return {
      ...entry,
      name: product?.name || entry.name,
      thumbnail: product?.thumbnail?.url || entry.thumbnail,
      available: Boolean(product),
      fileType: product?.fileType || '',
      fileSize: product?.fileSize || 0,
      lastAccessedAt: access?.lastAccessedAt || null,
      downloadCount: access?.count || 0,
      updates,
      hasUpdate: updates.some((update) => update.isNew),
    };
  });

  const recentDownloads = library
    .filter((item) => item.lastAccessedAt)
    .sort((a, b) => new Date(b.lastAccessedAt) - new Date(a.lastAccessedAt))
    .slice(0, 5);

  return {
    stats: {
      totalPurchases: stats.orders,
      totalSpent: stats.spent,
      downloadableProducts: stats.items,
      totalReviews: reviewCount,
    },
    recentPurchases: recentOrders.map((order) => serializeOrder(order)),
    library,
    recentDownloads,
  };
};

// ── Seller overview ───────────────────────────────────────────────────
export const getSellerOverview = async (sellerId) => {
  const sid = new mongoose.Types.ObjectId(sellerId);
  const rate = commissionRate();
  const keys = monthKeys(12);

  const [productAgg, salesFacet] = await Promise.all([
    Product.aggregate([
      { $match: { sellerId: sid } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          approved: { $sum: { $cond: [{ $eq: ['$status', PRODUCT_STATUS.APPROVED] }, 1, 0] } },
          pending: { $sum: { $cond: [{ $eq: ['$status', PRODUCT_STATUS.PENDING] }, 1, 0] } },
          rejected: { $sum: { $cond: [{ $eq: ['$status', PRODUCT_STATUS.REJECTED] }, 1, 0] } },
          archived: { $sum: { $cond: [{ $eq: ['$status', PRODUCT_STATUS.ARCHIVED] }, 1, 0] } },
          totalSales: { $sum: '$totalSales' },
          ratingSum: { $sum: { $multiply: ['$ratingAvg', '$ratingCount'] } },
          ratingCount: { $sum: '$ratingCount' },
        },
      },
    ]),
    Order.aggregate([
      { $match: { status: ORDER_STATUS.PAID, 'items.sellerId': sid } },
      { $unwind: '$items' },
      { $match: { 'items.sellerId': sid } },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                units: { $sum: '$items.quantity' },
                gross: { $sum: '$items.lineTotal' },
                orderIds: { $addToSet: '$_id' },
              },
            },
            { $project: { units: 1, gross: 1, orders: { $size: '$orderIds' } } },
          ],
          monthly: [
            {
              $group: {
                _id: { $dateToString: { format: '%Y-%m', date: '$paidAt' } },
                gross: { $sum: '$items.lineTotal' },
                units: { $sum: '$items.quantity' },
                orderIds: { $addToSet: '$_id' },
              },
            },
            { $sort: { _id: -1 } },
            { $limit: 12 },
            { $sort: { _id: 1 } },
            { $project: { gross: 1, units: 1, orders: { $size: '$orderIds' } } },
          ],
          bestSellers: [
            {
              $group: {
                _id: '$items.productId',
                name: { $first: '$items.name' },
                slug: { $first: '$items.slug' },
                thumbnail: { $first: '$items.thumbnail' },
                units: { $sum: '$items.quantity' },
                gross: { $sum: '$items.lineTotal' },
              },
            },
            { $sort: { units: -1, gross: -1 } },
            { $limit: 5 },
          ],
        },
      },
    ]),
  ]);

  const p = productAgg[0] || {};
  const facet = salesFacet[0] || { totals: [], monthly: [], bestSellers: [] };
  const totals = facet.totals[0] || { units: 0, gross: 0, orders: 0 };
  const commission = Math.round(totals.gross * rate);
  const net = totals.gross - commission;

  return {
    products: {
      total: p.total || 0,
      approved: p.approved || 0,
      pending: p.pending || 0,
      rejected: p.rejected || 0,
      archived: p.archived || 0,
    },
    sales: {
      totalSales: p.totalSales || 0,
      units: totals.units || 0,
      orders: totals.orders || 0,
      gross: totals.gross || 0,
      commission,
      net,
      commissionRate: rate,
    },
    rating: {
      average: p.ratingCount ? round2(p.ratingSum / p.ratingCount) : 0,
      count: p.ratingCount || 0,
    },
    monthly: fillMonths(facet.monthly, keys, (row) => {
      const gross = row.gross || 0;
      const fee = Math.round(gross * rate);
      return { gross, commission: fee, net: gross - fee, units: row.units || 0, orders: row.orders || 0 };
    }),
    bestSellers: facet.bestSellers.map((row) => {
      const fee = Math.round(row.gross * rate);
      return {
        productId: String(row._id),
        name: row.name,
        slug: row.slug,
        thumbnail: row.thumbnail || '',
        units: row.units,
        gross: row.gross,
        commission: fee,
        net: row.gross - fee,
      };
    }),
  };
};

// ── Seller sales (order items for own products, paid orders only) ─────
export const getSellerSales = async (sellerId, { skip, limit }) => {
  const sid = new mongoose.Types.ObjectId(sellerId);
  const rate = commissionRate();
  const match = { status: ORDER_STATUS.PAID, 'items.sellerId': sid };

  const [result] = await Order.aggregate([
    { $match: match },
    { $unwind: '$items' },
    { $match: { 'items.sellerId': sid } },
    {
      $facet: {
        items: [
          { $sort: { paidAt: -1, _id: -1 } },
          { $skip: skip },
          { $limit: limit },
          {
            $project: {
              orderId: '$_id',
              orderNumber: 1,
              buyerName: 1,
              paidAt: 1,
              createdAt: 1,
              productId: '$items.productId',
              productName: '$items.name',
              productSlug: '$items.slug',
              thumbnail: '$items.thumbnail',
              quantity: '$items.quantity',
              gross: '$items.lineTotal',
              commission: { $round: [{ $multiply: ['$items.lineTotal', rate] }, 0] },
              net: { $round: [{ $multiply: ['$items.lineTotal', 1 - rate] }, 0] },
            },
          },
        ],
        total: [{ $count: 'count' }],
        totals: [
          {
            $group: {
              _id: null,
              gross: { $sum: '$items.lineTotal' },
              units: { $sum: '$items.quantity' },
            },
          },
        ],
      },
    },
  ]);

  const items = (result?.items || []).map((row) => ({
    orderId: String(row.orderId),
    orderNumber: row.orderNumber,
    buyerName: row.buyerName || '',
    paidAt: row.paidAt,
    productId: String(row.productId),
    productName: row.productName,
    productSlug: row.productSlug,
    thumbnail: row.thumbnail || '',
    quantity: row.quantity,
    gross: row.gross,
    commission: row.commission,
    net: row.net,
  }));

  const total = result?.total?.[0]?.count || 0;
  const gross = result?.totals?.[0]?.gross || 0;
  const commission = Math.round(gross * rate);

  return {
    items,
    total,
    totals: { gross, commission, net: gross - commission, units: result?.totals?.[0]?.units || 0 },
  };
};

// ── Seller earnings history ───────────────────────────────────────────
export const getSellerEarnings = async (sellerId) => {
  const sid = new mongoose.Types.ObjectId(sellerId);
  const rate = commissionRate();

  const [result] = await Order.aggregate([
    { $match: { status: ORDER_STATUS.PAID, 'items.sellerId': sid } },
    { $unwind: '$items' },
    { $match: { 'items.sellerId': sid } },
    {
      $facet: {
        history: [
          {
            $group: {
              _id: '$_id',
              orderNumber: { $first: '$orderNumber' },
              paidAt: { $first: '$paidAt' },
              buyerName: { $first: '$buyerName' },
              items: { $sum: 1 },
              units: { $sum: '$items.quantity' },
              gross: { $sum: '$items.lineTotal' },
            },
          },
          { $sort: { paidAt: -1 } },
          { $limit: 100 },
          {
            $project: {
              orderNumber: 1,
              paidAt: 1,
              buyerName: 1,
              items: 1,
              units: 1,
              gross: 1,
              commission: { $round: [{ $multiply: ['$gross', rate] }, 0] },
              net: { $round: [{ $multiply: ['$gross', 1 - rate] }, 0] },
            },
          },
        ],
        totals: [
          {
            $group: {
              _id: null,
              gross: { $sum: '$items.lineTotal' },
              units: { $sum: '$items.quantity' },
              orderIds: { $addToSet: '$_id' },
            },
          },
          { $project: { gross: 1, units: 1, orders: { $size: '$orderIds' } } },
        ],
      },
    },
  ]);

  const totals = result?.totals?.[0] || { gross: 0, units: 0, orders: 0 };
  const commission = Math.round(totals.gross * rate);

  return {
    totals: {
      gross: totals.gross,
      commission,
      net: totals.gross - commission,
      units: totals.units,
      orders: totals.orders,
      commissionRate: rate,
    },
    history: (result?.history || []).map((row) => ({
      orderId: String(row._id),
      orderNumber: row.orderNumber,
      paidAt: row.paidAt,
      buyerName: row.buyerName || '',
      items: row.items,
      units: row.units,
      gross: row.gross,
      commission: row.commission,
      net: row.net,
    })),
  };
};

// ── Admin overview ────────────────────────────────────────────────────
export const getAdminOverview = async () => {
  const rate = commissionRate();
  const keys = monthKeys(12);

  const [userFacet, productFacet, orderFacet, allOrders, pendingProducts] = await Promise.all([
    User.aggregate([
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                totalUsers: { $sum: 1 },
                sellers: { $sum: { $cond: [{ $eq: ['$role', 'seller'] }, 1, 0] } },
                buyers: { $sum: { $cond: [{ $eq: ['$role', 'buyer'] }, 1, 0] } },
                admins: { $sum: { $cond: [{ $eq: ['$role', 'admin'] }, 1, 0] } },
                blocked: { $sum: { $cond: [{ $eq: ['$status', 'blocked'] }, 1, 0] } },
              },
            },
          ],
          monthly: [
            {
              $group: {
                _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } },
                count: { $sum: 1 },
                buyers: { $sum: { $cond: [{ $eq: ['$role', 'buyer'] }, 1, 0] } },
                sellers: { $sum: { $cond: [{ $eq: ['$role', 'seller'] }, 1, 0] } },
              },
            },
            { $sort: { _id: -1 } },
            { $limit: 12 },
            { $sort: { _id: 1 } },
          ],
        },
      },
    ]),
    Product.aggregate([
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                totalProducts: { $sum: 1 },
                pending: { $sum: { $cond: [{ $eq: ['$status', PRODUCT_STATUS.PENDING] }, 1, 0] } },
                approved: { $sum: { $cond: [{ $eq: ['$status', PRODUCT_STATUS.APPROVED] }, 1, 0] } },
                rejected: { $sum: { $cond: [{ $eq: ['$status', PRODUCT_STATUS.REJECTED] }, 1, 0] } },
                archived: { $sum: { $cond: [{ $eq: ['$status', PRODUCT_STATUS.ARCHIVED] }, 1, 0] } },
              },
            },
          ],
          byCategory: [
            { $group: { _id: '$categorySlug', name: { $first: '$categoryName' }, count: { $sum: 1 }, approved: { $sum: { $cond: [{ $eq: ['$status', PRODUCT_STATUS.APPROVED] }, 1, 0] } } } },
            { $sort: { count: -1 } },
          ],
        },
      },
    ]),
    Order.aggregate([
      { $match: { status: ORDER_STATUS.PAID } },
      {
        $facet: {
          totals: [
            {
              $group: {
                _id: null,
                paidOrders: { $sum: 1 },
                revenue: { $sum: '$total' },
                units: { $sum: { $size: '$items' } },
              },
            },
          ],
          monthly: [
            {
              $group: {
                _id: { $dateToString: { format: '%Y-%m', date: '$paidAt' } },
                revenue: { $sum: '$total' },
                orders: { $sum: 1 },
              },
            },
            { $sort: { _id: -1 } },
            { $limit: 12 },
            { $sort: { _id: 1 } },
          ],
        },
      },
    ]),
    Order.countDocuments({}),
    Product.find({ status: PRODUCT_STATUS.PENDING })
      .sort({ createdAt: -1 })
      .limit(5)
      .select('name slug sellerName sellerStoreName categoryName effectivePrice createdAt thumbnail status')
      .lean(),
  ]);

  const u = userFacet[0] || { totals: [], monthly: [] };
  const p = productFacet[0] || { totals: [], byCategory: [] };
  const o = orderFacet[0] || { totals: [], monthly: [] };
  const uTotals = u.totals[0] || { totalUsers: 0, sellers: 0, buyers: 0, admins: 0, blocked: 0 };
  const pTotals = p.totals[0] || { totalProducts: 0, pending: 0, approved: 0, rejected: 0, archived: 0 };
  const oTotals = o.totals[0] || { paidOrders: 0, revenue: 0, units: 0 };

  const revenue = oTotals.revenue || 0;
  const platformCommission = Math.round(revenue * rate);

  return {
    stats: {
      totalUsers: uTotals.totalUsers,
      sellers: uTotals.sellers,
      buyers: uTotals.buyers,
      admins: uTotals.admins,
      blocked: uTotals.blocked,
      totalProducts: pTotals.totalProducts,
      pendingApprovals: pTotals.pending,
      approvedProducts: pTotals.approved,
      totalOrders: allOrders,
      paidOrders: oTotals.paidOrders,
      verifiedRevenue: revenue,
      platformCommission,
      sellerNet: revenue - platformCommission,
    },
    monthlySales: fillMonths(o.monthly, keys, (row) => ({
      revenue: row.revenue || 0,
      orders: row.orders || 0,
      commission: Math.round((row.revenue || 0) * rate),
    })),
    monthlyRegistrations: fillMonths(u.monthly, keys, (row) => ({
      count: row.count || 0,
      buyers: row.buyers || 0,
      sellers: row.sellers || 0,
    })),
    categoryDistribution: p.byCategory.map((row) => ({
      categorySlug: row._id,
      name: row.name || row._id,
      count: row.count,
      approved: row.approved,
    })),
    pendingProducts: pendingProducts.map((product) => ({
      id: String(product._id),
      name: product.name,
      slug: product.slug,
      sellerName: product.sellerStoreName || product.sellerName || 'PixelMart Creator',
      categoryName: product.categoryName,
      effectivePrice: product.effectivePrice,
      thumbnail: product.thumbnail?.url || '',
      createdAt: product.createdAt,
      status: product.status,
    })),
  };
};
