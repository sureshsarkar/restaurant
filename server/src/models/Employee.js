import mongoose from 'mongoose';
const { Schema } = mongoose;

const employeeSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
    employeeCode: String,
    designation: String,
    joinedOn: Date,
    salary: { type: Number, default: 0 }, // paise per month
    assignedTables: [{ type: Schema.Types.ObjectId, ref: 'Table' }],
    // leave days are YYYY-MM-DD strings in the branch time zone, inclusive
    leaves: [{ from: { type: String, required: true }, to: { type: String, required: true }, days: Number, reason: String, status: { type: String, enum: ['pending', 'approved', 'rejected'], default: 'pending' }, requestedAt: { type: Date, default: Date.now }, decidedBy: Schema.Types.ObjectId, decidedAt: Date, decisionNote: String }],
    salaryRecords: [{ month: String, amount: Number, paidOn: Date, note: String, paidBy: Schema.Types.ObjectId, _id: false }],
    isActive: { type: Boolean, default: true },
  },
  { timestamps: true },
);

export const Employee = mongoose.model('Employee', employeeSchema);
