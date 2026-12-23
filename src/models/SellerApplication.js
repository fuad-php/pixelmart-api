import mongoose from 'mongoose';
import { APPLICATION_STATUS } from '../config/constants.js';

const { Schema, model } = mongoose;

const sellerApplicationSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    userEmail: { type: String, lowercase: true, trim: true, default: '' },
    userName: { type: String, trim: true, default: '' },
    userImage: { type: String, default: null },

    storeName: { type: String, required: true, trim: true, maxlength: 80 },
    storeDescription: { type: String, required: true, trim: true, maxlength: 1000 },
    portfolioUrl: { type: String, trim: true, default: '' },
    experience: { type: String, trim: true, maxlength: 600, default: '' },
    contactPhone: { type: String, trim: true, default: '' },

    status: {
      type: String,
      enum: Object.values(APPLICATION_STATUS),
      default: APPLICATION_STATUS.PENDING,
    },
    rejectionReason: { type: String, trim: true, default: '' },
    reviewedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

sellerApplicationSchema.index({ status: 1, createdAt: -1 });
sellerApplicationSchema.index({ createdAt: -1 });

export const SellerApplication = model('SellerApplication', sellerApplicationSchema);
export default SellerApplication;
