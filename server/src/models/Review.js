import mongoose from 'mongoose';
const { Schema } = mongoose;

// kind 'order' is the guest's overall rating of a visit (one per order); kind 'item' rates one dish of that order.
const reviewSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', required: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch', required: true },
    kind: { type: String, enum: ['order', 'item'], default: 'order' },
    order: { type: Schema.Types.ObjectId, ref: 'Order' },
    menuItem: { type: Schema.Types.ObjectId, ref: 'MenuItem' },
    customer: { type: Schema.Types.ObjectId, ref: 'Customer' },
    tableNumber: Number,
    rating: { type: Number, min: 1, max: 5, required: true },
    comment: { type: String, maxlength: 500 },
    isVisible: { type: Boolean, default: true },
  },
  { timestamps: true },
);
reviewSchema.index({ menuItem: 1, createdAt: -1 });
reviewSchema.index({ branch: 1, kind: 1, createdAt: -1 });
reviewSchema.index({ order: 1 }, { unique: true, partialFilterExpression: { kind: 'order' } });
reviewSchema.index({ order: 1, menuItem: 1 }, { unique: true, partialFilterExpression: { kind: 'item' } });

export const Review = mongoose.model('Review', reviewSchema);
