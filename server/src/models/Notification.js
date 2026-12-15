import mongoose from 'mongoose';
const { Schema } = mongoose;

const notificationSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch' },
    type: { type: String, required: true }, // new_order, food_ready, low_stock, ...
    title: String,
    message: String,
    audienceRoles: [String],
    audienceUser: { type: Schema.Types.ObjectId, ref: 'User' },
    payload: Schema.Types.Mixed,
    readBy: [{ type: Schema.Types.ObjectId, ref: 'User' }],
  },
  { timestamps: true },
);
notificationSchema.index({ restaurant: 1, branch: 1, createdAt: -1 });
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });

export const Notification = mongoose.model('Notification', notificationSchema);
