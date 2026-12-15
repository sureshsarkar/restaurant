import mongoose from 'mongoose';
const { Schema } = mongoose;

const ingredientSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    name: { type: String, required: true, trim: true },
    unit: { type: String, enum: ['kg', 'g', 'l', 'ml', 'pcs'], required: true },
    purchasePrice: { type: Number, default: 0 }, // paise per unit
    supplier: { type: Schema.Types.ObjectId, ref: 'Supplier' },
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);
ingredientSchema.index({ restaurant: 1, name: 1 }, { unique: true });

export const Ingredient = mongoose.model('Ingredient', ingredientSchema);
