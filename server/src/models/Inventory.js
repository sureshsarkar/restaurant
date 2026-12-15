import mongoose from 'mongoose';
const { Schema } = mongoose;

// Stock of one ingredient at one branch. Quantities are integer milli-units of the ingredient's unit (1.5 kg = 1500) so
// arithmetic is exact and stock can never go negative through rounding. The ledger is the StockMovement collection.
const inventorySchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    ingredient: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true },
    quantity: { type: Number, default: 0, min: 0 },
    reorderLevel: { type: Number, default: 0, min: 0 },
    lowNotifiedAt: Date, // set when a low-stock alert went out; cleared when stock is back above the reorder level
    batches: [{ quantity: Number, expiryDate: Date, receivedAt: Date, _id: false }],
  },
  { timestamps: true },
);
inventorySchema.index({ branch: 1, ingredient: 1 }, { unique: true });

export const Inventory = mongoose.model('Inventory', inventorySchema);
