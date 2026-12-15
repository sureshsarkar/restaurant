import mongoose from 'mongoose';
const { Schema } = mongoose;

// Sizes/portions (kind=size, exactly one chosen), add-ons & extra toppings (kind=addon, many).
const menuVariantSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    menuItem: { type: Schema.Types.ObjectId, ref: 'MenuItem', required: true, index: true },
    kind: { type: String, enum: ['size', 'addon'], required: true },
    name: { type: String, required: true },
    nameHi: String,
    priceDelta: { type: Number, default: 0 }, // paise, added to base price
    isDefault: { type: Boolean, default: false },
    isAvailable: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
  },
  { timestamps: true },
);

export const MenuVariant = mongoose.model('MenuVariant', menuVariantSchema);
