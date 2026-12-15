import { ROLES } from '@rms/shared';

/**
 * Builds the tenant filter for the current user. Every query on tenant data MUST start from this.
 * - super_admin: unrestricted (or restricted to ?restaurant= if given)
 * - owner: whole restaurant
 * - others: restaurant + only their assigned branches
 */
export function tenantFilter(user, { branch } = {}) {
  if (user.role === ROLES.SUPER_ADMIN) return branch ? { branch } : {};
  const f = { restaurant: user.restaurant };
  if (user.role === ROLES.OWNER) {
    if (branch) f.branch = branch;
    return f;
  }
  const allowed = (user.branches || []).map(String);
  if (branch) {
    f.branch = allowed.includes(String(branch)) ? branch : null; // null matches nothing
  } else {
    f.branch = { $in: user.branches || [] };
  }
  return f;
}

export function canAccessBranch(user, branchId) {
  if (user.role === ROLES.SUPER_ADMIN || user.role === ROLES.OWNER) return true;
  return (user.branches || []).map(String).includes(String(branchId));
}
