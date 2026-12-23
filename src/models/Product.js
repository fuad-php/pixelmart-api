import mongoose from 'mongoose';
import { FILE_TYPES, PRODUCT_STATUS, PRODUCT_STATUS_VALUES } from '../config/constants.js';

const { Schema, model } = mongoose;

const imageSchema = new Schema(
  {
    url: { type: String, required: true, trim: true },
    publicId: { type: String, default: null, trim: true },
  },
  { _id: false },
);

const fileSchema = new Schema(
  {
    // Cloudinary public id of the privately stored file. Never exposed publicly.
    key: { type: String, required: true, select: false },
    name: { type: String, trim: true, default: '' },
    format: { type: String, trim: true, lowercase: true, default: '' },
    bytes: { type: Number, default: 0 },
    uploadedAt: { type: Date, default: Date.now },
  },
  { _id: false },
);

const updateSchema = new Schema(
  {
    version: { type: String, trim: true, maxlength: 24, default: '1.0.1' },
    title: { type: String, trim: true, maxlength: 120, required: true },
    notes: { type: String, trim: true, maxlength: 2000, default: '' },
    createdAt: { type: Date, default: Date.now },
  },
  { _id: true },
);

const productSchema = new Schema(
  {
    name: { type: String, required: [true, 'Product name is required'], trim: true, maxlength: 120 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    categorySlug: { type: String, required: [true, 'Category is required'], trim: true },
    categoryName: { type: String, required: true, trim: true },

    shortDescription: { type: String, required: [true, 'Short description is required'], trim: true, maxlength: 240 },
    fullDescription: { type: String, required: [true, 'Full description is required'], trim: true, maxlength: 8000 },

    thumbnail: { type: imageSchema, required: true },
    previewImages: { type: [imageSchema], default: [] },

    file: { type: fileSchema, required: true },

    // All amounts are stored in integer cents (USD).
    price: { type: Number, required: [true, 'Regular price is required'], min: 0, max: 10_000_000 },
    discountPrice: { type: Number, default: null, min: 0, max: 10_000_000 },
    effectivePrice: { type: Number, required: true, min: 0 },

    tags: { type: [String], default: [] },
    fileType: { type: String, required: true, enum: FILE_TYPES },
    fileSize: { type: Number, required: true, min: 1 },

    status: { type: String, enum: PRODUCT_STATUS_VALUES, default: PRODUCT_STATUS.PENDING },
    rejectionReason: { type: String, trim: true, default: '' },

    sellerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    sellerName: { type: String, trim: true, default: '' },
    sellerStoreName: { type: String, trim: true, default: '' },

    ratingAvg: { type: Number, default: 0, min: 0, max: 5 },
    ratingCount: { type: Number, default: 0, min: 0 },
    totalSales: { type: Number, default: 0, min: 0 },

    updates: { type: [updateSchema], default: [] },
    approvedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

// Effective price drives all public price filters and sorting.
productSchema.pre('validate', function computeEffectivePrice() {
  const hasDiscount =
    this.discountPrice !== null &&
    this.discountPrice !== undefined &&
    this.discountPrice > 0 &&
    this.discountPrice < this.price;
  this.effectivePrice = hasDiscount ? this.discountPrice : this.price;
});

// Catalog query indexes (search / filter / sort combinations + dashboards).
productSchema.index({ status: 1, effectivePrice: 1 });
productSchema.index({ status: 1, totalSales: -1 });
productSchema.index({ status: 1, createdAt: -1 });
productSchema.index({ status: 1, categorySlug: 1, effectivePrice: 1 });
productSchema.index({ status: 1, ratingAvg: -1 });
productSchema.index({ status: 1, fileType: 1 });
productSchema.index({ sellerId: 1, status: 1 });
productSchema.index({ sellerId: 1, createdAt: -1 });
productSchema.index(
  {
    name: 'text',
    tags: 'text',
    shortDescription: 'text',
    fullDescription: 'text',
    sellerName: 'text',
    categoryName: 'text',
  },
  {
    name: 'product_text_search',
    weights: { name: 10, tags: 8, shortDescription: 5, sellerName: 4, categoryName: 3, fullDescription: 2 },
  },
);

export const Product = model('Product', productSchema);
export default Product;
