import mongoose from 'mongoose';
import { ROLES, ROLE_VALUES, USER_STATUS, VERIFICATION_STATUS } from '../config/constants.js';

const { Schema, model } = mongoose;

const verificationSchema = new Schema(
  {
    status: { type: String, enum: Object.values(VERIFICATION_STATUS), default: VERIFICATION_STATUS.NONE },
    legalName: { type: String, trim: true, default: '' },
    businessType: { type: String, trim: true, default: '' },
    documentUrl: { type: String, trim: true, default: '' },
    contactPhone: { type: String, trim: true, default: '' },
    submittedAt: { type: Date, default: null },
    reviewedAt: { type: Date, default: null },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    rejectionReason: { type: String, trim: true, default: '' },
  },
  { _id: false },
);

const storeSchema = new Schema(
  {
    name: { type: String, trim: true, default: '' },
    description: { type: String, trim: true, default: '', maxlength: 600 },
    contactPhone: { type: String, trim: true, default: '' },
    portfolioUrl: { type: String, trim: true, default: '' },
    logo: { type: String, trim: true, default: '' },
  },
  { _id: false },
);

const downloadSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    lastAccessedAt: { type: Date, default: Date.now },
    count: { type: Number, default: 0 },
  },
  { _id: false },
);

/**
 * Better Auth owns this collection ("user"): it stores name, email, emailVerified,
 * image and timestamps. Domain fields below are added by PixelMart.
 * `strict: false` keeps any future Better Auth fields intact.
 *
 * `platform` is embedded platform configuration (categories, coupons, contact
 * messages) and lives only on the admin account document that owns it.
 */
const userSchema = new Schema(
  {
    name: { type: String, trim: true, default: '' },
    email: { type: String, lowercase: true, trim: true },
    emailVerified: { type: Boolean, default: false },
    image: { type: String, default: null },
    role: { type: String, enum: ROLE_VALUES, default: ROLES.BUYER },
    status: { type: String, enum: Object.values(USER_STATUS), default: USER_STATUS.ACTIVE },
    phone: { type: String, trim: true, default: '' },
    bio: { type: String, trim: true, default: '', maxlength: 600 },
    wishlist: [{ type: Schema.Types.ObjectId, ref: 'Product' }],
    downloads: { type: [downloadSchema], default: [] },
    store: { type: storeSchema, default: () => ({}) },
    verification: { type: verificationSchema, default: () => ({}) },
    platform: { type: Schema.Types.Mixed, default: undefined },
  },
  {
    collection: 'user',
    strict: false,
    timestamps: true,
    minimize: false,
  },
);

userSchema.index({ role: 1, status: 1 });
userSchema.index({ createdAt: -1 });

export const User = model('User', userSchema);
export default User;
