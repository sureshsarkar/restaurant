import mongoose from 'mongoose';
const { Schema } = mongoose;

/**
 * One cashier shift at the till. Opened with a float, closed with a physical count. Expected cash is never stored while
 * open - it is calculated from the payments, refunds and cash movements stamped with this register - and is frozen on
 * close together with the variance, so a closed shift's report cannot drift.
 */
const cashRegisterSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    cashier: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    cashierName: String,
    status: { type: String, enum: ['open', 'closed'], default: 'open' },
    openingCash: { type: Number, required: true, min: 0 },
    openedAt: { type: Date, default: Date.now },
    movements: [{ type: { type: String, enum: ['pay_in', 'pay_out'] }, amount: { type: Number, min: 1 }, reason: String, at: { type: Date, default: Date.now }, by: { type: Schema.Types.ObjectId, ref: 'User' } }],
    closedAt: Date,
    closedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    countedCash: Number,
    note: String,
    // Frozen at close
    summary: {
      cashSales: Number, cashRefunds: Number, payIn: Number, payOut: Number, expectedCash: Number, variance: Number,
      byMethod: [{ method: String, count: Number, amount: Number, refunded: Number, _id: false }],
      orders: Number, grossSales: Number, refunded: Number,
    },
  },
  { timestamps: true },
);
// A cashier can have only one open till at a time (per branch).
cashRegisterSchema.index({ cashier: 1, branch: 1 }, { unique: true, partialFilterExpression: { status: 'open' } });
cashRegisterSchema.index({ branch: 1, openedAt: -1 });

export const CashRegister = mongoose.model('CashRegister', cashRegisterSchema);
