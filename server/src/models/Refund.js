import mongoose from 'mongoose';
const { Schema } = mongoose;

const refundSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    payment: { type: Schema.Types.ObjectId, ref: 'Payment', required: true, index: true },
    order: { type: Schema.Types.ObjectId, ref: 'Order' },
    splits: [{ order: { type: Schema.Types.ObjectId, ref: 'Order' }, amount: Number, _id: false }], // how the refund was spread over orders
    amount: { type: Number, required: true, min: 1 },
    reason: String,
    status: { type: String, enum: ['pending', 'processed', 'failed'], default: 'pending' },
    provider: String,
    providerRefundId: String,
    excessPart: { type: Number, default: 0 }, // part of the refund that was not tied to an order
    creditNotes: [{ type: Schema.Types.ObjectId, ref: 'Invoice' }],
    failureReason: String,
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    register: { type: Schema.Types.ObjectId, ref: 'CashRegister', index: true },
    idempotencyKey: String,
  },
  { timestamps: true },
);
refundSchema.index({ idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });
refundSchema.index({ providerRefundId: 1 }, { unique: true, partialFilterExpression: { providerRefundId: { $type: 'string' } } });

export const Refund = mongoose.model('Refund', refundSchema);
