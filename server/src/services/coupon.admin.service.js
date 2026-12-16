import { Coupon, MenuItem } from '../models/index.js';
import { actingRestaurant } from './scope.service.js';
import { ApiError } from '../utils/ApiError.js';
import { parsePagination, pageMeta } from '../utils/pagination.js';

const must = async (u) => { const r = await actingRestaurant(u); if (!r) throw ApiError.badRequest('No restaurant is associated with this account'); return r; };

async function checkRefs(restaurant, b) {
  const ids = [b.bogo?.buyItem, b.bogo?.getItem, ...(b.comboItems || []).map((c) => c.menuItem)].filter(Boolean).map(String);
  if (ids.length) {
    const found = await MenuItem.countDocuments({ _id: { $in: [...new Set(ids)] }, restaurant });
    if (found !== new Set(ids).size) throw ApiError.badRequest('Offer items must belong to your menu');
  }
}

export async function listCoupons(user, q) {
  const restaurant = await must(user);
  const { page, limit, skip } = parsePagination(q);
  const filter = { restaurant };
  if (q.active) filter.isActive = q.active === 'true';
  const [items, total] = await Promise.all([Coupon.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).lean(), Coupon.countDocuments(filter)]);
  return { items, meta: pageMeta(total, page, limit) };
}

export async function createCoupon(user, body) {
  const restaurant = await must(user);
  await checkRefs(restaurant, body);
  return Coupon.create({ ...body, restaurant });
}

export async function updateCoupon(user, id, body) {
  const restaurant = await must(user);
  const c = await Coupon.findOne({ _id: id, restaurant });
  if (!c) throw ApiError.notFound('Coupon not found');
  await checkRefs(restaurant, body);
  for (const [k, v] of Object.entries(body)) c[k] = v === null ? undefined : v;
  await c.save();
  return c;
}

/** Used coupons are deactivated (history keeps its reference); unused ones are deleted. */
export async function removeCoupon(user, id) {
  const restaurant = await must(user);
  const c = await Coupon.findOne({ _id: id, restaurant });
  if (!c) throw ApiError.notFound('Coupon not found');
  if (c.usedCount > 0) { c.isActive = false; await c.save(); return { deactivated: true }; }
  await c.deleteOne();
  return { deleted: true };
}
