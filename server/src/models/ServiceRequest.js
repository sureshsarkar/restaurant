import mongoose from 'mongoose';
import { SERVICE_REQUEST_KINDS } from '@rms/shared';
const { Schema } = mongoose;

/** A call for staff at a table: "call waiter", water, bill, help, or "please clean this table". */
const serviceRequestSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    table: { type: Schema.Types.ObjectId, ref: 'Table', required: true },
    tableNumber: Number,
    tableSession: { type: Schema.Types.ObjectId, ref: 'TableSession' },
    kind: { type: String, enum: SERVICE_REQUEST_KINDS, required: true },
    source: { type: String, enum: ['guest', 'staff'], default: 'guest' },
    status: { type: String, enum: ['open', 'acknowledged', 'done'], default: 'open' },
    reminders: { type: Number, default: 0 },
    requestedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    acknowledgedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    acknowledgedAt: Date,
    doneBy: { type: Schema.Types.ObjectId, ref: 'User' },
    doneAt: Date,
  },
  { timestamps: true },
);
serviceRequestSchema.index({ branch: 1, status: 1, createdAt: -1 });
serviceRequestSchema.index({ tableSession: 1, kind: 1, status: 1 });
// One live request per kind per table session: pressing the button twice must not pile up work.
serviceRequestSchema.index({ table: 1, kind: 1 }, { unique: true, partialFilterExpression: { status: { $in: ['open', 'acknowledged'] } } });
serviceRequestSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 14 });

export const ServiceRequest = mongoose.model('ServiceRequest', serviceRequestSchema);
