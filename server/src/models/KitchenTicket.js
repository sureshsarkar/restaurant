import mongoose from 'mongoose';
const { Schema } = mongoose;

// One ticket per (order, station). `seq` is a per-branch counter used for reconnect sync.
const kitchenTicketSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    order: { type: Schema.Types.ObjectId, ref: 'Order', required: true },
    station: { type: String, required: true },
    tableNumber: Number,
    items: [{ orderItem: Schema.Types.ObjectId, name: String, nameHi: String, quantity: Number, size: String, addOns: [String], notes: String, _id: false }],
    status: { type: String, enum: ['new', 'preparing', 'ready', 'served', 'cancelled'], default: 'new' },
    seq: { type: Number, required: true },
    startedAt: Date,
    readyAt: Date,
    printedCount: { type: Number, default: 0 },
  },
  { timestamps: true },
);
kitchenTicketSchema.index({ branch: 1, station: 1, status: 1 });
kitchenTicketSchema.index({ branch: 1, seq: 1 });
kitchenTicketSchema.index({ order: 1, station: 1 }, { unique: true });

export const KitchenTicket = mongoose.model('KitchenTicket', kitchenTicketSchema);
