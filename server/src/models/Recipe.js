import mongoose from 'mongoose';
const { Schema } = mongoose;

const recipeSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    menuItem: { type: Schema.Types.ObjectId, ref: 'MenuItem', required: true, unique: true },
    // quantity: milli-units of the ingredient's unit per ONE dish. `size` optional (a size name): lets "Large Pizza" consume more than "Small Pizza"
    lines: [{ ingredient: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true }, quantity: { type: Number, required: true, min: 0 }, size: String, _id: false }],
    deductAt: { type: String, enum: ['confirmed', 'preparing', 'ready'], default: 'preparing' },
  },
  { timestamps: true },
);

export const Recipe = mongoose.model('Recipe', recipeSchema);
