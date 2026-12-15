import mongoose from 'mongoose';
const { Schema } = mongoose;

const restaurantSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, unique: true, lowercase: true, trim: true },
    owner: { type: Schema.Types.ObjectId, ref: 'User' },
    logo: { url: String, publicId: String },
    address: { line1: String, line2: String, city: String, state: String, pincode: String, country: { type: String, default: 'India' } },
    phone: String,
    email: { type: String, lowercase: true, trim: true },
    gstin: { type: String, uppercase: true, trim: true },
    fssai: String,
    plan: { type: String, enum: ['free', 'standard', 'premium'], default: 'standard' },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

export const Restaurant = mongoose.model('Restaurant', restaurantSchema);
