import mongoose from 'mongoose';
const { Schema } = mongoose;

const menuItemSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    category: { type: Schema.Types.ObjectId, ref: 'Category', required: true },
    name: { type: String, required: true, trim: true },
    nameHi: String, // used for Hindi voice announcements
    description: String,
    images: [{ url: String, publicId: String }],
    basePrice: { type: Number, required: true, min: 0 }, // paise
    isVeg: { type: Boolean, default: true },
    isBestseller: { type: Boolean, default: false },
    isRecommended: { type: Boolean, default: false },
    ingredients: [String],
    allergens: [String],
    prepTimeMin: { type: Number, default: 15 },
    station: { type: String, default: 'main' }, // kitchen station key
    taxCategory: { type: String, default: 'default' }, // maps to Settings.taxRules
    rating: { avg: { type: Number, default: 0 }, count: { type: Number, default: 0 } },
    isAvailable: { type: Boolean, default: true }, // instant out-of-stock toggle
    isActive: { type: Boolean, default: true },
    offer: { type: { type: String, enum: ['percent', 'flat'] }, value: Number },
  },
  { timestamps: true },
);
menuItemSchema.index({ branch: 1, category: 1, isActive: 1 });
menuItemSchema.index({ name: 'text', description: 'text' });

export const MenuItem = mongoose.model('MenuItem', menuItemSchema);
