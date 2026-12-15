import mongoose from 'mongoose';
const { Schema } = mongoose;

// One row per provider event id: lets us ignore re-deliveries (providers retry until they get a 2xx).
const webhookEventSchema = new Schema(
  {
    provider: { type: String, required: true },
    eventId: { type: String, required: true },
    type: String,
    status: { type: String, enum: ['processing', 'done'], default: 'processing' },
  },
  { timestamps: true },
);
webhookEventSchema.index({ provider: 1, eventId: 1 }, { unique: true });
webhookEventSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 30 });

export const WebhookEvent = mongoose.model('WebhookEvent', webhookEventSchema);
