import { ROLES } from '@rms/shared';
import { Branch, Restaurant } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { canAccessBranch } from '../utils/scope.js';

/**
 * Resolves and authorises the branch an operation targets.
 * Explicit id -> must be accessible to the user. No id -> the user's only branch, else 400.
 */
export async function resolveBranch(user, branchId) {
  let id = branchId;
  if (!id) {
    if (user.role === ROLES.OWNER || user.role === ROLES.SUPER_ADMIN) {
      const q = user.role === ROLES.OWNER ? { restaurant: user.restaurant, isActive: true } : { isActive: true };
      const all = await Branch.find(q).limit(2).lean();
      if (all.length === 1) id = all[0]._id;
    } else if (user.branches?.length === 1) id = user.branches[0];
  }
  if (!id) throw ApiError.badRequest('branch is required');
  if (!canAccessBranch(user, id)) throw ApiError.forbidden('You do not have access to this branch');
  const filter = { _id: id };
  if (user.role !== ROLES.SUPER_ADMIN) filter.restaurant = user.restaurant;
  const branch = await Branch.findOne(filter);
  if (!branch) throw ApiError.notFound('Branch not found');
  return branch;
}

/**
 * The restaurant a request works on. Staff have one. A platform admin belongs to none, so they work on the oldest
 * restaurant (the same one the dashboard shows). Returns null when there is no restaurant yet.
 */
export async function actingRestaurant(user) {
  if (user.restaurant) return user.restaurant;
  if (user.role !== ROLES.SUPER_ADMIN) return null;
  const r = await Restaurant.findOne({}).sort({ createdAt: 1 }).select('_id').lean();
  return r?._id || null;
}
