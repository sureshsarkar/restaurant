import mongoose from 'mongoose';
import { PAYMENT_METHODS } from '@rms/shared';
const { Schema } = mongoose;

// One payment can settle several orders of a table (combined bill) or only part of one (split / partial payment).
const allocationSchema = new Schema(
  {
    order: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
    amount: { type: Number, required: true, min: 1 }, // what the payer meant to pay towards this order
    applied: { type: Number, default: 0 }, // what was actually credited (less than `amount` only if the order was settled meanwhile)
    refunded: { type: Number, default: 0 },
  },
  { _id: false },
);

const paymentSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    order: { type: Schema.Types.ObjectId, ref: 'Order', index: true }, // first order, for quick lookups
    allocations: [allocationSchema],
    tableSession: { type: Schema.Types.ObjectId, ref: 'TableSession', index: true },
    invoice: { type: Schema.Types.ObjectId, ref: 'Invoice' },
    amount: { type: Number, required: true, min: 1 },
    excessRefunded: { type: Number, default: 0 },
    excess: { type: Number, default: 0 }, // captured money that no longer had an order to settle -> needs a refund
    currency: { type: String, default: 'INR' },
    method: { type: String, enum: [...PAYMENT_METHODS, 'razorpay', 'other'], default: 'razorpay' },
    gatewayMethod: String, // upi / card / netbanking / wallet as reported by the gateway
    provider: { type: String, enum: ['razorpay', 'mock', 'manual'], default: 'manual' },
    providerOrderId: String,
    providerPaymentId: String,
    providerSignature: String,
    reference: String, // UPI ref / card slip no. for payments taken at the counter
    status: { type: String, enum: ['created', 'pending', 'captured', 'failed', 'refunded', 'partially_refunded'], default: 'created' },
    failureReason: String,
    refundedAmount: { type: Number, default: 0 },
    receivedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    register: { type: Schema.Types.ObjectId, ref: 'CashRegister', index: true }, // the cashier's open register when staff took this payment
    idempotencyKey: String,
    capturedAt: Date,
    reconciledAt: Date,
    webhookEventIds: [String],
  },
  { timestamps: true },
);
paymentSchema.index({ providerPaymentId: 1 }, { unique: true, partialFilterExpression: { providerPaymentId: { $type: 'string' } } });
paymentSchema.index({ providerOrderId: 1 });
paymentSchema.index({ idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });
paymentSchema.index({ branch: 1, createdAt: -1 });
paymentSchema.index({ status: 1, createdAt: 1 });

export const Payment = mongoose.model('Payment', paymentSchema);
