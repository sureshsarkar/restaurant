import { DEFAULT_ROLE_PERMISSIONS, ROLES } from '@rms/shared';
import { Role } from '../models/index.js';

/** Effective permissions = restaurant override (Role collection) or the shared default matrix. */
export async function getPermissions(user) {
  if (user.role === ROLES.SUPER_ADMIN || !user.restaurant) return [...(DEFAULT_ROLE_PERMISSIONS[user.role] || [])];
  const override = await Role.findOne({ restaurant: user.restaurant, key: user.role }).lean();
  return override ? override.permissions : [...(DEFAULT_ROLE_PERMISSIONS[user.role] || [])];
}
