import mongoose from 'mongoose';
const { Schema } = mongoose;

const tableSessionSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true, index: true },
    table: { type: Schema.Types.ObjectId, ref: 'Table', required: true },
    status: { type: String, enum: ['active', 'closed'], default: 'active' },
    guests: Number,
    waiter: { type: Schema.Types.ObjectId, ref: 'User' },
    startedAt: { type: Date, default: Date.now },
    closedAt: Date,
    closedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    qrVersion: Number, // guest tokens carry this; bumped when staff regenerate/revoke the QR (a table transfer keeps it)
    billRequestedAt: Date,
    transfers: [{ from: { type: Schema.Types.ObjectId, ref: 'Table' }, to: { type: Schema.Types.ObjectId, ref: 'Table' }, at: Date, by: { type: Schema.Types.ObjectId, ref: 'User' }, _id: false }],
    closeNote: String,
  },
  { timestamps: true },
);
// Only one active session per table.
tableSessionSchema.index({ table: 1 }, { unique: true, partialFilterExpression: { status: 'active' } });

export const TableSession = mongoose.model('TableSession', tableSessionSchema);
