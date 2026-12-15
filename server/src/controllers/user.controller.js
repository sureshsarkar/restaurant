import { DEFAULT_ROLE_PERMISSIONS, PERMISSIONS, ROLES, ROLE_LABELS, STAFF_ROLES } from '@rms/shared';
import * as users from '../services/user.service.js';
import { Role, AuditLog } from '../models/index.js';
import { audit } from '../services/audit.service.js';
import { ApiError } from '../utils/ApiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { parsePagination, pageMeta } from '../utils/pagination.js';

const send = (res, data, status = 200, meta) => res.status(status).json({ success: true, data, ...(meta && { meta }) });

export const list = asyncHandler(async (req, res) => {
  const { items, meta } = await users.listUsers(req.user, req.query);
  send(res, items, 200, meta);
});
export const get = asyncHandler(async (req, res) => send(res, await users.getUser(req.user, req.params.id)));

export const create = asyncHandler(async (req, res) => {
  const result = await users.createUser(req.user, req.body);
  audit(req, 'user.create', { entity: 'User', entityId: result.user.id, meta: { role: result.user.role } });
  send(res, result, 201);
});

export const update = asyncHandler(async (req, res) => {
  const user = await users.updateUser(req.user, req.params.id, req.body);
  audit(req, 'user.update', { entity: 'User', entityId: req.params.id, meta: { fields: Object.keys(req.body) } });
  send(res, user);
});

export const resetPassword = asyncHandler(async (req, res) => {
  const result = await users.adminResetPassword(req.user, req.params.id, req.body.password);
  audit(req, 'user.password_reset', { entity: 'User', entityId: req.params.id });
  send(res, result);
});

// ---- Roles & permissions ----
export const listRoles = asyncHandler(async (req, res) => {
  const overrides = req.user.restaurant ? await Role.find({ restaurant: req.user.restaurant }).lean() : [];
  const roles = STAFF_ROLES.map((key) => {
    const o = overrides.find((r) => r.key === key);
    return { key, name: ROLE_LABELS[key], permissions: o ? o.permissions : DEFAULT_ROLE_PERMISSIONS[key], customized: Boolean(o) };
  });
  send(res, { roles, catalog: Object.values(PERMISSIONS) });
});

const LOCKED_ROLES = [ROLES.OWNER, ROLES.SUPER_ADMIN, ROLES.CUSTOMER];
export const updateRole = asyncHandler(async (req, res) => {
  const { key } = req.params;
  if (!STAFF_ROLES.includes(key) || LOCKED_ROLES.includes(key)) throw ApiError.badRequest('This role cannot be customised');
  const catalog = Object.values(PERMISSIONS);
  const bad = req.body.permissions.filter((p) => !catalog.includes(p));
  if (bad.length) throw ApiError.badRequest(`Unknown permissions: ${bad.join(', ')}`);
  // A role can never be granted platform-level permissions.
  const permissions = [...new Set(req.body.permissions)].filter((p) => p !== PERMISSIONS.RESTAURANTS_MANAGE);
  const role = await Role.findOneAndUpdate(
    { restaurant: req.user.restaurant, key },
    { $set: { permissions, name: ROLE_LABELS[key] } },
    { upsert: true, returnDocument: 'after' },
  );
  audit(req, 'role.update', { entity: 'Role', entityId: role._id, meta: { key, count: permissions.length } });
  send(res, { key, permissions });
});

export const resetRole = asyncHandler(async (req, res) => {
  await Role.deleteOne({ restaurant: req.user.restaurant, key: req.params.key });
  audit(req, 'role.reset', { entity: 'Role', meta: { key: req.params.key } });
  send(res, { key: req.params.key, permissions: DEFAULT_ROLE_PERMISSIONS[req.params.key] });
});

// ---- Audit log ----
export const auditLogs = asyncHandler(async (req, res) => {
  const { page, limit, skip } = parsePagination(req.query);
  const filter = req.user.role === ROLES.SUPER_ADMIN ? {} : { restaurant: req.user.restaurant };
  if (req.query.action) filter.action = new RegExp(`^${String(req.query.action).replace(/[^\w.]/g, '')}`);
  const [items, total] = await Promise.all([
    AuditLog.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('actor', 'name email role').lean(),
    AuditLog.countDocuments(filter),
  ]);
  send(res, items, 200, pageMeta(total, page, limit));
});
