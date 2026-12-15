import mongoose from 'mongoose';
const { Schema } = mongoose;

// Append-only stock ledger. `quantity` is signed milli-units of the ingredient's unit (1.5 kg = 1500).
const stockMovementSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    ingredient: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true },
    type: { type: String, enum: ['purchase', 'consumption', 'adjustment', 'wastage'], required: true },
    quantity: { type: Number, required: true },
    shortfall: { type: Number, default: 0 }, // consumption the shelf could not cover (never taken below zero)
    balanceAfter: Number,
    unitCost: Number, // paise per unit at the time
    order: { type: Schema.Types.ObjectId, ref: 'Order' },
    orderItem: { type: Schema.Types.ObjectId, ref: 'OrderItem' },
    purchase: { type: Schema.Types.ObjectId, ref: 'Purchase' },
    note: String,
    by: { type: Schema.Types.ObjectId, ref: 'User' },
    at: { type: Date, default: Date.now },
  },
  { timestamps: false },
);
stockMovementSchema.index({ branch: 1, ingredient: 1, at: -1 });
stockMovementSchema.index({ branch: 1, type: 1, at: -1 });
// One consumption entry per dish line and ingredient: a second deduction for the same line is impossible.
stockMovementSchema.index({ orderItem: 1, ingredient: 1 }, { unique: true, partialFilterExpression: { type: 'consumption' } });

export const StockMovement = mongoose.model('StockMovement', stockMovementSchema);
