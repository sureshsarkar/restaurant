import mongoose from 'mongoose';
import { EXPENSE_CATEGORIES } from '@rms/shared';
const { Schema } = mongoose;

// Money out. `source` tells where it came from: typed in by staff (editable), booked automatically when a salary is paid or a
// purchase order is received (read-only here; fix it where it came from). Voided rows are kept for the audit trail and ignored by reports.
const expenseSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    category: { type: String, enum: EXPENSE_CATEGORIES, required: true },
    title: String,
    vendor: String,
    note: String,
    amount: { type: Number, required: true, min: 1 }, // paise
    date: { type: Date, required: true }, // start of the local calendar day it belongs to
    paymentMethod: String,
    source: { type: String, enum: ['manual', 'salary', 'purchase'], default: 'manual' },
    ref: { type: Schema.Types.ObjectId }, // the purchase order for source 'purchase'
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
    voidedAt: Date,
    voidedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    voidReason: String,
  },
  { timestamps: true },
);
expenseSchema.index({ branch: 1, date: -1 });
expenseSchema.index({ restaurant: 1, date: -1 });
// A purchase order can book its expense only once.
expenseSchema.index({ source: 1, ref: 1 }, { unique: true, partialFilterExpression: { source: 'purchase' } });

export const Expense = mongoose.model('Expense', expenseSchema);
