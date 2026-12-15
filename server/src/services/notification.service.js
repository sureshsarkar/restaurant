import { Notification } from '../models/index.js';
import { emitBranch } from './realtime.service.js';

/** Stores an in-app notification and pushes it to the branch's staff in real time. Never throws into the caller's flow. */
export async function notifyBranch({ restaurant, branch, type, title, message, audienceRoles, audienceUser, payload }) {
  try {
    const n = await Notification.create({ restaurant, branch, type, title, message, audienceRoles, audienceUser, payload });
    emitBranch(branch, 'notification:new', { id: n._id, type, title, message, audienceRoles, payload, at: n.createdAt });
    return n;
  } catch {
    return null;
  }
}
