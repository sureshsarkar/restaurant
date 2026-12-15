import mongoose from 'mongoose';
import { ROLE_LIST } from '@rms/shared';
const { Schema } = mongoose;

const userSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', index: true }, // null for super_admin
    branches: [{ type: Schema.Types.ObjectId, ref: 'Branch' }],
    role: { type: String, enum: ROLE_LIST, required: true },
    name: { type: String, required: true, trim: true, maxlength: 100 },
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    phone: { type: String, trim: true },
    passwordHash: { type: String, required: true, select: false },
    isActive: { type: Boolean, default: true },
    mustChangePassword: { type: Boolean, default: false },
    failedLogins: { type: Number, default: 0 },
    lockedUntil: Date,
    lastLoginAt: Date,
    passwordChangedAt: Date,
    resetTokenHash: { type: String, select: false },
    resetTokenExpires: { type: Date, select: false },
    language: { type: String, enum: ['en', 'hi'], default: 'en' },
    avatar: { url: String, publicId: String },
  },
  { timestamps: true },
);
userSchema.index({ restaurant: 1, role: 1 });

userSchema.methods.toSafeJSON = function toSafeJSON() {
  return {
    id: this._id,
    name: this.name,
    email: this.email,
    phone: this.phone,
    role: this.role,
    restaurant: this.restaurant,
    branches: this.branches,
    isActive: this.isActive,
    language: this.language,
    mustChangePassword: this.mustChangePassword,
    lastLoginAt: this.lastLoginAt,
    createdAt: this.createdAt,
  };
};

export const User = mongoose.model('User', userSchema);
