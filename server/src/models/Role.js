import mongoose from 'mongoose';
const { Schema } = mongoose;

// Per-restaurant override of the default permission matrix in @rms/shared.
const roleSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    key: { type: String, required: true },
    name: { type: String, required: true },
    permissions: [String],
    isSystem: { type: Boolean, default: true },
  },
  { timestamps: true },
);
roleSchema.index({ restaurant: 1, key: 1 }, { unique: true });

export const Role = mongoose.model('Role', roleSchema);
