import mongoose from 'mongoose';
const { Schema } = mongoose;

const categorySchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    parent: { type: Schema.Types.ObjectId, ref: 'Category', default: null }, // subcategories
    name: { type: String, required: true, trim: true },
    nameHi: String,
    image: { url: String, publicId: String },
    sortOrder: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);
categorySchema.index({ branch: 1, parent: 1, sortOrder: 1 });

export const Category = mongoose.model('Category', categorySchema);
