const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;

const mapUpdate = (update) => ({
  id: String(update._id),
  version: update.version || '1.0.0',
  title: update.title || '',
  notes: update.notes || '',
  createdAt: update.createdAt,
});

/** Shape returned to public visitors. Never contains the private file key. */
export const publicProduct = (doc) => {
  if (!doc) return null;
  const p = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(p._id),
    name: p.name,
    slug: p.slug,
    categorySlug: p.categorySlug,
    categoryName: p.categoryName,
    shortDescription: p.shortDescription,
    fullDescription: p.fullDescription,
    thumbnail: { url: p.thumbnail?.url || '', publicId: p.thumbnail?.publicId || null },
    previewImages: (p.previewImages || []).map((img) => ({ url: img.url, publicId: img.publicId || null })),
    price: p.price,
    discountPrice: p.discountPrice ?? null,
    effectivePrice: p.effectivePrice ?? p.price,
    tags: p.tags || [],
    fileType: p.fileType,
    fileSize: p.fileSize,
    file: {
      format: p.file?.format || p.fileType,
      bytes: p.file?.bytes || p.fileSize,
    },
    seller: {
      id: String(p.sellerId),
      name: p.sellerStoreName || p.sellerName || 'PixelMart Creator',
      ownerName: p.sellerName || '',
    },
    ratingAvg: round2(p.ratingAvg),
    ratingCount: p.ratingCount || 0,
    totalSales: p.totalSales || 0,
    updates: (p.updates || []).map(mapUpdate),
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
    approvedAt: p.approvedAt || null,
  };
};

/** Seller's own view: adds moderation status, rejection reason and file metadata. */
export const sellerProduct = (doc) => {
  const base = publicProduct(doc);
  if (!base) return null;
  const p = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    ...base,
    status: p.status,
    rejectionReason: p.rejectionReason || '',
    fileName: p.file?.name || '',
  };
};

/** Admin view: seller view plus seller contact email when available. */
export const adminProduct = (doc) => {
  const base = sellerProduct(doc);
  if (!base) return null;
  const p = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    ...base,
    sellerEmail: p.sellerEmail || undefined,
  };
};

export const publicReview = (doc) => {
  if (!doc) return null;
  const r = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(r._id),
    productId: String(r.productId),
    productName: r.productName || '',
    productSlug: r.productSlug || '',
    rating: r.rating,
    comment: r.comment,
    buyer: { id: String(r.buyerId), name: r.buyerName || 'PixelMart Buyer', image: r.buyerImage || null },
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    ...(r.isRemoved !== undefined ? { isRemoved: Boolean(r.isRemoved), removalReason: r.removalReason || '' } : {}),
  };
};

export const publicUser = (doc) => {
  if (!doc) return null;
  const u = typeof doc.toObject === 'function' ? doc.toObject() : doc;
  return {
    id: String(u._id),
    name: u.name || '',
    image: u.image || null,
    bio: u.bio || '',
    role: u.role || 'buyer',
    storeName: u.store?.name || '',
    displayName: u.store?.name || u.name || 'PixelMart Creator',
    verified: u.verification?.status === 'approved',
    createdAt: u.createdAt,
  };
};

export const meShape = (userDoc) => {
  const u = typeof userDoc.toObject === 'function' ? userDoc.toObject() : userDoc;
  return {
    id: String(u._id),
    name: u.name || '',
    email: u.email || '',
    image: u.image || null,
    role: u.role || 'buyer',
    status: u.status || 'active',
    phone: u.phone || '',
    bio: u.bio || '',
    store: {
      name: u.store?.name || '',
      description: u.store?.description || '',
      contactPhone: u.store?.contactPhone || '',
      portfolioUrl: u.store?.portfolioUrl || '',
    },
    verification: {
      status: u.verification?.status || 'none',
      legalName: u.verification?.legalName || '',
      businessType: u.verification?.businessType || '',
      documentUrl: u.verification?.documentUrl || '',
      contactPhone: u.verification?.contactPhone || '',
      submittedAt: u.verification?.submittedAt || null,
      reviewedAt: u.verification?.reviewedAt || null,
      rejectionReason: u.verification?.rejectionReason || '',
    },
    verified: u.verification?.status === 'approved',
    wishlistCount: Array.isArray(u.wishlist) ? u.wishlist.length : 0,
    createdAt: u.createdAt,
  };
};

export const adminUserRow = (u) => ({
  id: String(u._id),
  name: u.name || '',
  email: u.email || '',
  image: u.image || null,
  role: u.role || 'buyer',
  status: u.status || 'active',
  verified: u.verification?.status === 'approved',
  createdAt: u.createdAt,
});

export const serializeOrder = (order, { includeBuyer = false } = {}) => {
  if (!order) return null;
  const o = typeof order.toObject === 'function' ? order.toObject() : order;
  return {
    id: String(o._id),
    orderNumber: o.orderNumber,
    status: o.status,
    paymentStatus: o.status === 'paid' ? 'paid' : o.status,
    subtotal: o.subtotal,
    discount: o.discount || 0,
    total: o.total,
    currency: o.currency || 'usd',
    coupon: o.coupon ? { code: o.coupon.code, type: o.coupon.type, value: o.coupon.value, discountAmount: o.coupon.discountAmount } : null,
    items: (o.items || []).map((item) => ({
      productId: String(item.productId),
      name: item.name,
      slug: item.slug,
      thumbnail: item.thumbnail || '',
      categorySlug: item.categorySlug || '',
      sellerId: String(item.sellerId),
      sellerName: item.sellerName || '',
      regularPrice: item.regularPrice,
      unitPrice: item.unitPrice,
      quantity: item.quantity,
      lineTotal: item.lineTotal,
    })),
    paidAt: o.paidAt || null,
    createdAt: o.createdAt,
    updatedAt: o.updatedAt,
    ...(includeBuyer
      ? { buyer: { id: String(o.buyerId), name: o.buyerName || '', email: o.buyerEmail || '' } }
      : {}),
  };
};

export const serializePayment = (payment) => {
  if (!payment) return null;
  const p = typeof payment.toObject === 'function' ? payment.toObject() : payment;
  return {
    id: String(p._id),
    orderId: String(p.orderId),
    orderNumber: p.orderNumber || '',
    buyer: { id: String(p.buyerId), name: p.buyerName || '', email: p.buyerEmail || '' },
    transactionId: p.transactionId || '',
    gateway: p.gateway || 'stripe',
    amount: p.amount,
    currency: p.currency || 'usd',
    status: p.status,
    validationDate: p.validationDate || null,
    gatewayRef: {
      sessionId: p.gatewayRef?.sessionId || '',
      paymentIntentId: p.gatewayRef?.paymentIntentId || '',
      receiptUrl: p.gatewayRef?.receiptUrl || '',
      paymentMethodType: p.gatewayRef?.paymentMethodType || '',
      cardBrand: p.gatewayRef?.cardBrand || '',
      cardLast4: p.gatewayRef?.cardLast4 || '',
      livemode: Boolean(p.gatewayRef?.livemode),
      verifiedVia: p.gatewayRef?.verifiedVia || 'none',
    },
    createdAt: p.createdAt,
  };
};

export { round2 };
