import { Product } from '../../models/Product.js';
import { User } from '../../models/User.js';
import { Order } from '../../models/Order.js';
import { ApiError } from '../../utils/ApiError.js';
import { uniqueSlug } from '../../utils/slugify.js';
import { verifyUploadToken } from '../../utils/signedToken.js';
import { sellerProduct } from '../../utils/serializers.js';
import { destroyAsset } from '../../config/cloudinary.js';
import { PRODUCT_STATUS } from '../../config/constants.js';
import { findCategoryBySlug } from '../platform/platform.service.js';
import { normalizeTags } from './product.validation.js';

const resolveActiveCategory = async (slug) => {
  const category = await findCategoryBySlug(slug);
  if (!category || category.active === false) {
    throw ApiError.badRequest('Please choose an active category.', 'INVALID_CATEGORY');
  }
  return category;
};

const cleanupAssets = async (product) => {
  await Promise.allSettled([
    product.file?.key ? destroyAsset(product.file.key, { resourceType: 'raw', deliveryType: 'private' }) : null,
    product.thumbnail?.publicId ? destroyAsset(product.thumbnail.publicId) : null,
    ...(product.previewImages || []).map((image) => (image.publicId ? destroyAsset(image.publicId) : null)),
  ]);
};

export const createSellerProduct = async (user, body) => {
  const category = await resolveActiveCategory(body.categorySlug);
  const fileInfo = verifyUploadToken(body.file.token, user.id);
  const seller = await User.findById(user.id).select('name store').lean();

  const product = new Product({
    name: body.name,
    slug: await uniqueSlug(Product, body.name),
    categorySlug: category.slug,
    categoryName: category.name,
    shortDescription: body.shortDescription,
    fullDescription: body.fullDescription,
    thumbnail: { url: body.thumbnail.url, publicId: body.thumbnail.publicId || null },
    previewImages: (body.previewImages || []).map((image) => ({ url: image.url, publicId: image.publicId || null })),
    file: {
      key: fileInfo.fileKey,
      name: fileInfo.fileName || body.file.name || 'asset',
      format: fileInfo.format,
      bytes: fileInfo.bytes,
      uploadedAt: new Date(),
    },
    price: body.price,
    discountPrice: body.discountPrice ?? null,
    tags: normalizeTags(body.tags),
    fileType: fileInfo.format,
    fileSize: fileInfo.bytes,
    status: PRODUCT_STATUS.PENDING,
    sellerId: user.id,
    sellerName: seller?.name || user.name,
    sellerStoreName: seller?.store?.name || '',
  });

  await product.save();
  return sellerProduct(product);
};

export const updateSellerProduct = async (user, productId, body) => {
  // +file.key lets us clean up the previous private file when it is replaced.
  const product = await Product.findOne({ _id: productId, sellerId: user.id }).select('+file.key');
  if (!product) throw ApiError.notFound('Product not found.', 'PRODUCT_NOT_FOUND');

  let previousFileKey = null;

  if (body.categorySlug !== undefined) {
    const category = await resolveActiveCategory(body.categorySlug);
    product.categorySlug = category.slug;
    product.categoryName = category.name;
  }
  if (body.name !== undefined) product.name = body.name;
  if (body.shortDescription !== undefined) product.shortDescription = body.shortDescription;
  if (body.fullDescription !== undefined) product.fullDescription = body.fullDescription;
  if (body.thumbnail !== undefined) {
    product.thumbnail = { url: body.thumbnail.url, publicId: body.thumbnail.publicId || null };
  }
  if (body.previewImages !== undefined) {
    product.previewImages = body.previewImages.map((image) => ({ url: image.url, publicId: image.publicId || null }));
  }
  if (body.price !== undefined) product.price = body.price;
  if (body.discountPrice !== undefined) product.discountPrice = body.discountPrice;
  if (body.tags !== undefined) product.tags = normalizeTags(body.tags);

  if (body.file !== undefined) {
    const fileInfo = verifyUploadToken(body.file.token, user.id);
    previousFileKey = product.file?.key || null;
    product.file = {
      key: fileInfo.fileKey,
      name: fileInfo.fileName || body.file.name || 'asset',
      format: fileInfo.format,
      bytes: fileInfo.bytes,
      uploadedAt: new Date(),
    };
    product.fileType = fileInfo.format;
    product.fileSize = fileInfo.bytes;
  }

  if (product.discountPrice !== null && product.discountPrice !== undefined && product.discountPrice >= product.price) {
    throw ApiError.badRequest('Discount price must be lower than the regular price.', 'VALIDATION_ERROR', [
      { field: 'discountPrice', message: 'Discount price must be lower than the regular price' },
    ]);
  }

  // Material changes always require fresh admin approval.
  product.status = PRODUCT_STATUS.PENDING;
  product.rejectionReason = '';
  product.approvedAt = null;

  await product.save();

  if (previousFileKey && previousFileKey !== product.file.key) {
    destroyAsset(previousFileKey, { resourceType: 'raw', deliveryType: 'private' }).catch(() => {});
  }

  return sellerProduct(product);
};

export const archiveSellerProduct = async (user, productId) => {
  const product = await Product.findOneAndUpdate(
    { _id: productId, sellerId: user.id },
    { $set: { status: PRODUCT_STATUS.ARCHIVED } },
    { new: true },
  );
  if (!product) throw ApiError.notFound('Product not found.', 'PRODUCT_NOT_FOUND');
  return sellerProduct(product);
};

/**
 * Deletes a product only when it has never been sold. Products with paid sales are
 * archived instead so existing buyers keep their download access.
 */
export const deleteSellerProduct = async (user, productId) => {
  const product = await Product.findOne({ _id: productId, sellerId: user.id }).select('+file.key');
  if (!product) throw ApiError.notFound('Product not found.', 'PRODUCT_NOT_FOUND');

  const hasPaidOrders = await Order.exists({ status: 'paid', 'items.productId': product._id });
  if (product.totalSales > 0 || hasPaidOrders) {
    product.status = PRODUCT_STATUS.ARCHIVED;
    await product.save();
    return { id: String(product._id), archived: true, deleted: false };
  }

  await Product.deleteOne({ _id: product._id });
  cleanupAssets(product).catch(() => {});
  return { id: String(product._id), archived: false, deleted: true };
};

export const addProductUpdate = async (user, productId, { version, title, notes }) => {
  const product = await Product.findOne({ _id: productId, sellerId: user.id });
  if (!product) throw ApiError.notFound('Product not found.', 'PRODUCT_NOT_FOUND');
  if (product.status !== PRODUCT_STATUS.APPROVED) {
    throw ApiError.badRequest('Only approved products can publish an update.', 'PRODUCT_NOT_APPROVED');
  }

  const nextVersion = version || `1.0.${product.updates.length + 1}`;
  product.updates.push({ version: nextVersion, title, notes: notes || '', createdAt: new Date() });
  await product.save();
  return sellerProduct(product);
};
