import mongoose from 'mongoose';
const { Schema } = mongoose;

// Snapshot of menu data at order time (name/price) so later menu edits never change history.
const orderItemSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    order: { type: Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
    menuItem: { type: Schema.Types.ObjectId, ref: 'MenuItem', required: true },
    name: { type: String, required: true },
    nameHi: String,
    size: { variant: Schema.Types.ObjectId, name: String, priceDelta: Number },
    addOns: [{ variant: Schema.Types.ObjectId, name: String, priceDelta: Number, _id: false }],
    quantity: { type: Number, required: true, min: 1 },
    unitPrice: { type: Number, required: true }, // paise, includes variant + add-ons
    lineTotal: { type: Number, required: true },
    taxCategory: String,
    notes: String,
    station: { type: String, default: 'main' },
    status: { type: String, enum: ['placed', 'preparing', 'ready', 'served', 'cancelled'], default: 'placed' },
    inventoryDeducted: { type: Boolean, default: false }, // set atomically with the stock deduction so a line is never deducted twice
  },
  { timestamps: true },
);

export const OrderItem = mongoose.model('OrderItem', orderItemSchema);
