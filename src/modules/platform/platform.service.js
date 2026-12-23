import mongoose from 'mongoose';
import { User } from '../../models/User.js';
import { DEFAULT_CATEGORIES } from '../../config/constants.js';
import { ApiError } from '../../utils/ApiError.js';

const PLATFORM_QUERY = { 'platform.categories': { $exists: true } };

const defaultCategories = () =>
  DEFAULT_CATEGORIES.map((category) => ({ _id: new mongoose.Types.ObjectId(), ...category, active: true }));

/** Read-only config with safe defaults (never writes). */
export const getPlatformConfig = async () => {
  const doc = await User.findOne(PLATFORM_QUERY).select('platform').lean();
  const platform = doc?.platform || {};
  const categories = Array.isArray(platform.categories) && platform.categories.length > 0
    ? platform.categories
    : DEFAULT_CATEGORIES.map((category) => ({ _id: category.slug, ...category, active: true }));
  return {
    categories,
    coupons: Array.isArray(platform.coupons) ? platform.coupons : [],
    messages: Array.isArray(platform.messages) ? platform.messages : [],
  };
};

/** Finds the admin document that holds platform config, creating it on the oldest admin if needed. */
export const ensurePlatformDoc = async () => {
  const existing = await User.findOne(PLATFORM_QUERY);
  if (existing) return existing;

  const admin = await User.findOne({ role: 'admin' }).sort({ createdAt: 1 });
  if (!admin) return null;

  admin.platform = { categories: defaultCategories(), coupons: [], messages: [] };
  admin.markModified('platform');
  await admin.save();
  return admin;
};

/**
 * Applies a mutation to the embedded platform document and saves it.
 * The mutator receives the platform object and may return any value.
 */
export const mutatePlatform = async (mutator) => {
  const doc = await ensurePlatformDoc();
  if (!doc) {
    throw ApiError.unavailable('Platform configuration is not ready yet.', 'PLATFORM_NOT_READY');
  }
  const platform = doc.platform && typeof doc.platform === 'object' ? doc.platform : {};
  platform.categories = Array.isArray(platform.categories) ? platform.categories : [];
  platform.coupons = Array.isArray(platform.coupons) ? platform.coupons : [];
  platform.messages = Array.isArray(platform.messages) ? platform.messages : [];

  const result = await mutator(platform);

  doc.platform = platform;
  doc.markModified('platform');
  await doc.save();
  return result;
};

export const findCategoryBySlug = async (slug) => {
  const { categories } = await getPlatformConfig();
  return categories.find((category) => category.slug === slug) || null;
};

export default { getPlatformConfig, ensurePlatformDoc, mutatePlatform, findCategoryBySlug };
