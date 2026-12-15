import mongoose from 'mongoose';
const { Schema } = mongoose;

// reservation: booked ahead; walk_in: seated at once; waitlist: waiting for a table (no table, start = when they joined).
const reservationSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    table: { type: Schema.Types.ObjectId, ref: 'Table' },
    customer: { type: Schema.Types.ObjectId, ref: 'Customer' },
    customerName: { type: String, default: 'Guest', trim: true, maxlength: 80 },
    phone: { type: String, trim: true },
    guests: { type: Number, required: true, min: 1, max: 100 },
    start: { type: Date, required: true },
    end: { type: Date, required: true },
    kind: { type: String, enum: ['reservation', 'walk_in', 'waitlist'], default: 'reservation' },
    status: { type: String, enum: ['pending', 'confirmed', 'seated', 'cancelled', 'no_show', 'completed'], default: 'confirmed' },
    notes: { type: String, maxlength: 300 },
    cancelReason: String,
    seatedAt: Date,
    session: { type: Schema.Types.ObjectId, ref: 'TableSession' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);
reservationSchema.index({ branch: 1, table: 1, start: 1 });
reservationSchema.index({ branch: 1, start: 1 });
reservationSchema.index({ branch: 1, kind: 1, status: 1, createdAt: 1 });

export const Reservation = mongoose.model('Reservation', reservationSchema);
