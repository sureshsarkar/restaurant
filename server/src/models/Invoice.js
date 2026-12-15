import mongoose from 'mongoose';
const { Schema } = mongoose;

// An invoice is a frozen snapshot of what was billed; payment details are read live from the Payment records.
const invoiceSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    type: { type: String, enum: ['invoice', 'credit_note'], default: 'invoice' },
    invoiceNo: { type: String, required: true },
    orders: [{ type: Schema.Types.ObjectId, ref: 'Order' }], // many orders can be merged into one bill
    orderNos: [String],
    tableSession: { type: Schema.Types.ObjectId, ref: 'TableSession' },
    tableNumber: Number,
    customerName: String,
    customerPhone: String,
    customerEmail: String,
    lines: [{ name: String, detail: String, quantity: Number, unitPrice: Number, lineTotal: Number, _id: false }],
    subtotal: { type: Number, default: 0 },
    discount: { type: Number, default: 0 },
    taxes: [{ name: String, rateBp: Number, amount: Number, _id: false }],
    taxTotal: { type: Number, default: 0 },
    taxIncluded: { type: Number, default: 0 },
    tip: { type: Number, default: 0 },
    grandTotal: { type: Number, default: 0 },
    couponCode: String,
    currency: { type: String, default: 'INR' },
    seller: { name: String, address: String, gstin: String, fssai: String, phone: String, email: String, logoUrl: String, footer: String }, // snapshot
    originalInvoice: { type: Schema.Types.ObjectId, ref: 'Invoice' }, // for credit notes
    refund: { type: Schema.Types.ObjectId, ref: 'Refund' },
    reason: String,
    shareToken: String, // unguessable token behind the "share by link / WhatsApp" URL; removing it revokes the link
    emailedTo: [String],
    emailedAt: Date,
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);
invoiceSchema.index({ restaurant: 1, invoiceNo: 1 }, { unique: true });
invoiceSchema.index({ branch: 1, createdAt: -1 });
invoiceSchema.index({ shareToken: 1 }, { unique: true, partialFilterExpression: { shareToken: { $type: 'string' } } });
invoiceSchema.index({ orders: 1 });

export const Invoice = mongoose.model('Invoice', invoiceSchema);
