import mongoose from 'mongoose';
const { Schema } = mongoose;

const attendanceSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    employee: { type: Schema.Types.ObjectId, ref: 'Employee', required: true },
    date: { type: String, required: true }, // YYYY-MM-DD in branch timezone
    checkIn: Date,
    checkOut: Date,
    status: { type: String, enum: ['present', 'absent', 'half_day', 'leave'], default: 'present' },
    source: { type: String, enum: ['self', 'manager', 'leave'], default: 'self' },
    note: String,
    markedBy: { type: Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);
attendanceSchema.index({ employee: 1, date: 1 }, { unique: true });

export const Attendance = mongoose.model('Attendance', attendanceSchema);
