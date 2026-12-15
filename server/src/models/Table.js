import mongoose from 'mongoose';
import { TABLE_STATUS } from '@rms/shared';
const { Schema } = mongoose;

const tableSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    number: { type: Number, required: true },
    label: String,
    capacity: { type: Number, default: 4, min: 1 },
    area: String,
    status: { type: String, enum: Object.values(TABLE_STATUS), default: TABLE_STATUS.AVAILABLE },
    position: { x: { type: Number, default: 0 }, y: { type: Number, default: 0 } },
    mergedInto: { type: Schema.Types.ObjectId, ref: 'Table' }, // set on the extra tables of a merged group; the primary table owns the session
    unavailableReason: { type: String, enum: ['cleaning', 'out_of_service'] },
    assignedWaiter: { type: Schema.Types.ObjectId, ref: 'User' },
    qrToken: { type: String, required: true, unique: true },
    qrVersion: { type: Number, default: 1 },
    qrRevoked: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
    reservationSeq: { type: Number, default: 0 }, // bumped inside every booking transaction so two bookings for one table conflict instead of overlapping
  },
  { timestamps: true },
);
tableSchema.index({ branch: 1, number: 1 }, { unique: true });

export const Table = mongoose.model('Table', tableSchema);
