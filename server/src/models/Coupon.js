import mongoose from 'mongoose';
const { Schema } = mongoose;

const couponSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branches: [{ type: Schema.Types.ObjectId, ref: 'Branch' }], // empty = all branches
    code: { type: String, required: true, uppercase: true, trim: true },
    description: String,
    kind: { type: String, enum: ['percent', 'flat', 'first_order', 'bogo', 'combo', 'happy_hour', 'festival'], required: true },
    value: Number, // percent (0-100) or paise
    maxDiscount: Number,
    minOrderValue: { type: Number, default: 0 },
    validFrom: Date,
    validTo: Date,
    happyHour: { startHour: Number, endHour: Number, days: [Number] },
    bogo: { buyItem: Schema.Types.ObjectId, getItem: Schema.Types.ObjectId },
    comboItems: [{ menuItem: Schema.Types.ObjectId, quantity: Number, _id: false }],
    usageLimit: Number,
    perCustomerLimit: Number,
    usedCount: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);
couponSchema.index({ restaurant: 1, code: 1 }, { unique: true });

export const Coupon = mongoose.model('Coupon', couponSchema);
