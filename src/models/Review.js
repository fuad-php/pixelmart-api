import mongoose from 'mongoose';

const { Schema, model } = mongoose;

const reviewSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    productName: { type: String, default: '' },
    productSlug: { type: String, default: '' },
    sellerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },

    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    buyerName: { type: String, default: '' },
    buyerImage: { type: String, default: null },

    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
    rating: { type: Number, required: true, min: 1, max: 5 },
    comment: { type: String, required: true, trim: true, minlength: 3, maxlength: 1200 },

    // Admin moderation (soft removal keeps an audit trail)
    isRemoved: { type: Boolean, default: false },
    removalReason: { type: String, trim: true, default: '' },
    removedAt: { type: Date, default: null },
    removedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);

// One review per buyer per product
reviewSchema.index({ productId: 1, buyerId: 1 }, { unique: true });
reviewSchema.index({ productId: 1, createdAt: -1 });
reviewSchema.index({ sellerId: 1, createdAt: -1 });
reviewSchema.index({ buyerId: 1, createdAt: -1 });
reviewSchema.index({ createdAt: -1 });
reviewSchema.index({ isRemoved: 1, createdAt: -1 });

export const Review = model('Review', reviewSchema);
export default Review;
