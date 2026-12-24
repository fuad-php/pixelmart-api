import mongoose from 'mongoose';
import { ORDER_STATUS, ORDER_STATUS_VALUES } from '../config/constants.js';

const { Schema, model } = mongoose;

const orderItemSchema = new Schema(
  {
    productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
    name: { type: String, required: true },
    slug: { type: String, required: true },
    thumbnail: { type: String, default: '' },
    categorySlug: { type: String, default: '' },
    sellerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    sellerName: { type: String, default: '' },
    regularPrice: { type: Number, required: true },
    // Final unit price after the product's own discount (before order coupon allocation)
    unitPrice: { type: Number, required: true },
    quantity: { type: Number, default: 1, min: 1 },
    // Unit price minus this item's proportional share of the order coupon
    lineTotal: { type: Number, required: true },
  },
  { _id: false },
);

const couponSchema = new Schema(
  {
    code: { type: String, required: true, uppercase: true, trim: true },
    type: { type: String, enum: ['percent', 'fixed'], required: true },
    value: { type: Number, required: true },
    discountAmount: { type: Number, required: true },
  },
  { _id: false },
);

const orderSchema = new Schema(
  {
    orderNumber: { type: String, required: true, unique: true },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    buyerName: { type: String, default: '' },
    buyerEmail: { type: String, lowercase: true, trim: true, default: '' },

    items: {
      type: [orderItemSchema],
      validate: [(items) => Array.isArray(items) && items.length > 0, 'An order needs at least one item'],
    },

    coupon: { type: couponSchema, default: null },

    subtotal: { type: Number, required: true, min: 0 },
    discount: { type: Number, default: 0, min: 0 },
    total: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'usd' },

    status: { type: String, enum: ORDER_STATUS_VALUES, default: ORDER_STATUS.PENDING },
    stripeSessionId: { type: String, default: null },
    paymentIntentId: { type: String, default: null },
    paidAt: { type: Date, default: null },
    salesAppliedAt: { type: Date, default: null },
    failureReason: { type: String, default: '' },
  },
  { timestamps: true },
);

orderSchema.index({ buyerId: 1, createdAt: -1 });
orderSchema.index({ status: 1, createdAt: -1 });
orderSchema.index({ status: 1, paidAt: -1 });
orderSchema.index({ stripeSessionId: 1 }, { sparse: true });
orderSchema.index({ 'items.sellerId': 1, status: 1, paidAt: -1 });
orderSchema.index({ buyerEmail: 1 });

export const Order = model('Order', orderSchema);
export default Order;
