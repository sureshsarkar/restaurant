import { AuditLog } from '../models/index.js';
import { logger } from '../config/logger.js';

/** Fire-and-forget audit entry. Never throws into the request path. */
export function audit(req, action, { entity, entityId, meta, actor, restaurant, branch } = {}) {
  const user = actor || req.user;
  return AuditLog.create({
    restaurant: restaurant ?? user?.restaurant,
    branch,
    actor: user?._id ?? user?.id,
    actorRole: user?.role,
    action,
    entity,
    entityId: entityId ? String(entityId) : undefined,
    meta,
    ip: req.ip,
    userAgent: req.get?.('user-agent'),
  }).catch((err) => logger.error({ err }, 'audit log failed'));
}
