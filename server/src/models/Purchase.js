import mongoose from 'mongoose';
const { Schema } = mongoose;

const purchaseSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    supplier: { type: Schema.Types.ObjectId, ref: 'Supplier', required: true },
    poNumber: { type: String, required: true },
    status: { type: String, enum: ['draft', 'ordered', 'received', 'cancelled'], default: 'draft' },
    // quantity in milli-units of the ingredient's unit, unitPrice in paise per whole unit
    lines: [{ ingredient: { type: Schema.Types.ObjectId, ref: 'Ingredient', required: true }, quantity: { type: Number, required: true, min: 1 }, unitPrice: { type: Number, required: true, min: 0 }, expiryDate: Date, _id: false }],
    note: String,
    expectedOn: Date,
    total: { type: Number, default: 0 },
    receivedAt: Date,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);
purchaseSchema.index({ branch: 1, poNumber: 1 }, { unique: true });

export const Purchase = mongoose.model('Purchase', purchaseSchema);
