import mongoose from 'mongoose';
const { Schema } = mongoose;

const supplierSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true, index: true },
    name: { type: String, required: true },
    contactPerson: String,
    phone: String,
    email: String,
    gstin: String,
    address: String,
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

export const Supplier = mongoose.model('Supplier', supplierSchema);
