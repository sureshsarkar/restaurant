import mongoose from 'mongoose';
import { ORDER_STATUS, PAYMENT_STATUS, ORDER_TYPES } from '@rms/shared';
const { Schema } = mongoose;

const taxLineSchema = new Schema({ name: String, rateBp: Number, amount: Number }, { _id: false });

const orderSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    orderNo: { type: String, required: true }, // human readable, per-branch sequence
    type: { type: String, enum: ORDER_TYPES, default: 'dine_in' },
    table: { type: Schema.Types.ObjectId, ref: 'Table' },
    tableSession: { type: Schema.Types.ObjectId, ref: 'TableSession', index: true },
    customer: { type: Schema.Types.ObjectId, ref: 'Customer' },
    loyaltyAwardedAt: Date, // set once, atomically, when points are earned for this order
    loyaltyRedeemed: { points: Number, amount: Number, restoredAt: Date, _id: false },
    customerName: String,
    customerPhone: String,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' }, // null when placed by a guest
    source: { type: String, enum: ['guest', 'waiter', 'pos'], default: 'guest' },
    deliveryAddress: String,
    manualDiscount: { type: { type: String, enum: ['percent', 'amount'] }, value: Number, amount: Number, reason: String, by: { type: Schema.Types.ObjectId, ref: 'User' }, _id: false },
    assignedWaiter: { type: Schema.Types.ObjectId, ref: 'User' },
    status: { type: String, enum: Object.values(ORDER_STATUS), default: ORDER_STATUS.PLACED },
    paymentStatus: { type: String, enum: Object.values(PAYMENT_STATUS), default: PAYMENT_STATUS.UNPAID },
    paymentMode: { type: String, enum: ['prepaid', 'postpaid'], default: 'postpaid' },
    releasedToKitchenAt: Date,
    delayedNotifiedAt: Date, // set once when the delayed-order alert has fired
    priority: { type: String, enum: ['normal', 'high', 'urgent'], default: 'normal' },
    specialInstructions: String,
    statusHistory: [{ status: String, at: { type: Date, default: Date.now }, by: { type: Schema.Types.ObjectId, ref: 'User' }, reason: String, _id: false }],
    cancelReason: String,
    totals: {
      subtotal: { type: Number, default: 0 }, // after item-level offers
      offerSavings: { type: Number, default: 0 }, // informational: saved by item offers
      taxIncluded: { type: Number, default: 0 }, // portion of taxTotal already inside prices (inclusive rules)
      discount: { type: Number, default: 0 },
      taxes: [taxLineSchema],
      taxTotal: { type: Number, default: 0 },
      tip: { type: Number, default: 0 },
      grandTotal: { type: Number, default: 0 },
      paid: { type: Number, default: 0 },
      refunded: { type: Number, default: 0 },
    },
    coupon: { code: String, discount: Number, id: { type: Schema.Types.ObjectId, ref: 'Coupon' } },
    invoice: { type: Schema.Types.ObjectId, ref: 'Invoice' }, // the bill this order belongs to (set once)
    paymentChoice: { type: String, enum: ['pay_now', 'pay_at_counter', 'pay_after_dining'], default: 'pay_at_counter' },
    idempotencyKey: String,
    inventoryDeducted: { type: Boolean, default: false },
    estimatedReadyAt: Date,
    readyAt: Date,
    servedAt: Date,
  },
  { timestamps: true },
);
orderSchema.index({ branch: 1, orderNo: 1 }, { unique: true });
orderSchema.index({ idempotencyKey: 1 }, { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } });
orderSchema.index({ branch: 1, status: 1, createdAt: -1 });

export const Order = mongoose.model('Order', orderSchema);
