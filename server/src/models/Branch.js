import mongoose from 'mongoose';
const { Schema } = mongoose;

const branchSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    name: { type: String, required: true, trim: true },
    code: { type: String, required: true, uppercase: true, trim: true },
    address: { line1: String, line2: String, city: String, state: String, pincode: String },
    phone: String,
    timezone: { type: String, default: 'Asia/Kolkata' },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);
branchSchema.index({ restaurant: 1, code: 1 }, { unique: true });

export const Branch = mongoose.model('Branch', branchSchema);
