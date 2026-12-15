import mongoose from 'mongoose';
const { Schema } = mongoose;

const loyaltySchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    customer: { type: Schema.Types.ObjectId, ref: 'Customer', required: true, index: true },
    order: { type: Schema.Types.ObjectId, ref: 'Order' },
    type: { type: String, enum: ['earn', 'redeem', 'restore', 'adjust', 'birthday'], required: true },
    points: { type: Number, required: true }, // negative for redeem
    balanceAfter: Number,
    year: Number, // birthday bonus: once per calendar year
    by: { type: Schema.Types.ObjectId, ref: 'User' },
    note: String,
  },
  { timestamps: true },
);
// One earn, one redeem and one restore per order; one birthday bonus per customer per year. Duplicates are impossible, not just unlikely.
loyaltySchema.index({ order: 1, type: 1 }, { unique: true, partialFilterExpression: { order: { $type: 'objectId' } } });
loyaltySchema.index({ customer: 1, type: 1, year: 1 }, { unique: true, partialFilterExpression: { type: 'birthday' } });

export const LoyaltyTransaction = mongoose.model('LoyaltyTransaction', loyaltySchema);
