import mongoose from 'mongoose';
import { PAYMENT_STATUS, PAYMENT_STATUS_VALUES } from '../config/constants.js';

const { Schema, model } = mongoose;

/**
 * Whitelisted, non-sensitive gateway details for support and auditing.
 * Never stores card numbers, CVC, secrets or raw gateway payloads.
 */
const gatewayRefSchema = new Schema(
  {
    sessionId: { type: String, default: '' },
    paymentIntentId: { type: String, default: '' },
    receiptUrl: { type: String, default: '' },
    paymentMethodType: { type: String, default: '' },
    cardBrand: { type: String, default: '' },
    cardLast4: { type: String, default: '' },
    livemode: { type: Boolean, default: false },
    verifiedVia: { type: String, enum: ['verify', 'webhook', 'none'], default: 'none' },
  },
  { _id: false },
);

const paymentSchema = new Schema(
  {
    orderId: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
    orderNumber: { type: String, default: '' },
    buyerId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    buyerName: { type: String, default: '' },
    buyerEmail: { type: String, lowercase: true, trim: true, default: '' },

    transactionId: { type: String, default: '', index: true },
    gateway: { type: String, default: 'stripe' },
    amount: { type: Number, required: true, min: 0 },
    currency: { type: String, default: 'usd' },
    status: { type: String, enum: PAYMENT_STATUS_VALUES, default: PAYMENT_STATUS.PENDING },
    validationDate: { type: Date, default: null },

    gatewayRef: { type: gatewayRefSchema, default: () => ({}) },
  },
  { timestamps: true },
);

paymentSchema.index({ orderId: 1 });
paymentSchema.index({ status: 1, createdAt: -1 });
paymentSchema.index({ buyerId: 1, createdAt: -1 });

export const Payment = model('Payment', paymentSchema);
export default Payment;
