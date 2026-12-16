import { Restaurant, Branch } from '../models/index.js';
import * as svc from '../services/restaurant.service.js';
import { audit } from '../services/audit.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';
import { ROLES } from '@rms/shared';
import { resolveBranch, actingRestaurant } from '../services/scope.service.js';

const send = (res, data, status = 200, meta) => res.status(status).json({ success: true, data, ...(meta && { meta }) });

export const me = asyncHandler(async (req, res) => send(res, await svc.getMyRestaurant(req.user)));
export const updateMe = asyncHandler(async (req, res) => {
  const r = await svc.updateMyRestaurant(req.user, req.body);
  audit(req, 'restaurant.update', { entity: 'Restaurant', entityId: r._id, meta: { fields: Object.keys(req.body) } });
  send(res, r);
});
export const listAll = asyncHandler(async (_req, res) => send(res, await Restaurant.find().sort({ createdAt: -1 }).lean()));
export const create = asyncHandler(async (req, res) => {
  const out = await svc.createRestaurant(req.body);
  audit(req, 'restaurant.create', { entity: 'Restaurant', entityId: out.restaurant._id, restaurant: out.restaurant._id });
  send(res, out, 201);
});

export const settings = asyncHandler(async (req, res) => send(res, await svc.getSettings(req.user)));
export const updateSettings = asyncHandler(async (req, res) => {
  const s = await svc.updateSettings(req.user, req.body);
  audit(req, 'settings.update', { entity: 'Settings', entityId: s._id, meta: { sections: Object.keys(req.body) } });
  send(res, s);
});

// ---- branches ----
export const listBranches = asyncHandler(async (req, res) => {
  const u = req.user;
  const filter = u.role === ROLES.SUPER_ADMIN ? {} : { restaurant: u.restaurant };
  if (![ROLES.SUPER_ADMIN, ROLES.OWNER].includes(u.role)) filter._id = { $in: u.branches };
  if (req.query.all !== 'true') filter.isActive = true;
  send(res, await Branch.find(filter).sort({ name: 1 }).lean());
});
export const createBranch = asyncHandler(async (req, res) => {
  const restaurant = await actingRestaurant(req.user);
  if (!restaurant) throw ApiError.badRequest('No restaurant is associated with this account');
  const b = await Branch.create({ ...req.body, restaurant });
  audit(req, 'branch.create', { entity: 'Branch', entityId: b._id, branch: b._id });
  send(res, b, 201);
});
export const updateBranch = asyncHandler(async (req, res) => {
  const b = await resolveBranch(req.user, req.params.id);
  if (req.body.isActive === false) {
    const active = await Branch.countDocuments({ restaurant: b.restaurant, isActive: true, _id: { $ne: b._id } });
    if (!active) throw ApiError.badRequest('You cannot deactivate your only active branch');
  }
  const { address, ...rest } = req.body;
  Object.assign(b, rest);
  if (address) b.address = { ...(b.address?.toObject?.() ?? {}), ...address };
  await b.save();
  audit(req, 'branch.update', { entity: 'Branch', entityId: b._id, branch: b._id });
  send(res, b);
});
