import mongoose from 'mongoose';
const { Schema } = mongoose;

const auditLogSchema = new Schema(
  {
    restaurant: { type: Schema.Types.ObjectId, ref: 'Restaurant', index: true },
    branch: { type: Schema.Types.ObjectId, ref: 'Branch' },
    actor: { type: Schema.Types.ObjectId, ref: 'User' },
    actorRole: String,
    action: { type: String, required: true }, // e.g. auth.login, user.create
    entity: String,
    entityId: String,
    meta: Schema.Types.Mixed,
    ip: String,
    userAgent: String,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
auditLogSchema.index({ restaurant: 1, createdAt: -1 });
auditLogSchema.index({ actor: 1, createdAt: -1 });

export const AuditLog = mongoose.model('AuditLog', auditLogSchema);
