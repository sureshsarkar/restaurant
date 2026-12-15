import mongoose from 'mongoose';
const { Schema } = mongoose;

const shiftSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    employee: { type: Schema.Types.ObjectId, ref: 'Employee', required: true },
    date: { type: String, required: true },
    startTime: { type: String, required: true }, // HH:mm (same day: end must be after start)
    endTime: { type: String, required: true },
    note: String,
    // Cashier register session data (opening/closing float, reconciliation)
    register: { openingCash: Number, closingCash: Number, expectedCash: Number, openedAt: Date, closedAt: Date, note: String },
  },
  { timestamps: true },
);
shiftSchema.index({ branch: 1, date: 1 });

export const Shift = mongoose.model('Shift', shiftSchema);
