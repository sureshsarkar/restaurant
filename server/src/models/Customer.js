import mongoose from 'mongoose';
const { Schema } = mongoose;

const customerSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    name: String,
    phone: String,
    email: { type: String, lowercase: true },
    birthday: Date,
    loyaltyPoints: { type: Number, default: 0, min: 0 },
    tier: { type: String, enum: ['none', 'silver', 'gold', 'platinum'], default: 'none' },
    discountPercent: { type: Number, default: 0 },
    totalOrders: { type: Number, default: 0 },
    totalSpent: { type: Number, default: 0 },
    lastVisitAt: Date,
    marketingConsent: { type: Boolean, default: false },
    anonymisedAt: Date,
  },
  { timestamps: true },
);
customerSchema.index({ restaurant: 1, phone: 1 }, { unique: true, partialFilterExpression: { phone: { $type: 'string' } } });

export const Customer = mongoose.model('Customer', customerSchema);
