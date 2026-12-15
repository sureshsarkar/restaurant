import mongoose from 'mongoose';
import { Customer, LoyaltyTransaction, MenuItem, Notification, Order, OrderItem, Review } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { parsePagination, pageMeta } from '../utils/pagination.js';
import { tenantFilter } from '../utils/scope.js';
import { ROLES } from '@rms/shared';
import { notifyBranch } from './notification.service.js';
import { loyaltyRules, memberView, findMember } from './loyalty.service.js';
import { zonedDayStart } from './payment.service.js';

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const view = (c, rules) => ({ ...memberView(c, rules), email: c.email, marketingConsent: c.marketingConsent, lastVisitAt: c.lastVisitAt, customDiscountPercent: c.discountPercent || 0, createdAt: c.createdAt });

async function mine(user, id) {
  const c = await Customer.findOne({ _id: id, restaurant: user.restaurant });
  if (!c) throw ApiError.notFound('Customer not found');
  return c;
}

export async function listCustomers(user, q) {
  const { rules } = await loyaltyRules(user.restaurant);
  const { page, limit, skip } = parsePagination(q, { defaultLimit: 25 });
  const f = { restaurant: user.restaurant, anonymisedAt: null };
  if (q.search) { const re = new RegExp(esc(q.search.trim()), 'i'); f.$or = [{ name: re }, { phone: re }, { email: re }]; }
  if (q.tier) f.tier = q.tier;
  const sort = { recent: { lastVisitAt: -1 }, spent: { totalSpent: -1 }, points: { loyaltyPoints: -1 }, orders: { totalOrders: -1 } }[q.sort || 'recent'];
  const [items, total] = await Promise.all([Customer.find(f).sort({ ...sort, _id: 1 }).skip(skip).limit(limit).lean(), Customer.countDocuments(f)]);
  return { items: items.map((c) => view(c, rules)), meta: pageMeta(total, page, limit) };
}

/** Counter lookup by phone: points, tier and discount, so the cashier can offer them before ordering. */
export async function lookup(user, phone) {
  const { rules } = await loyaltyRules(user.restaurant);
  const c = await findMember(user.restaurant, phone);
  return c ? { found: true, member: memberView(c, rules), rules: { enabled: rules.enabled, minRedeem: rules.minRedeem, pointValue: rules.pointValue } } : { found: false, rules: { enabled: rules.enabled, minRedeem: rules.minRedeem, pointValue: rules.pointValue } };
}

export async function customerDetail(user, id) {
  const c = await mine(user, id);
  const { rules } = await loyaltyRules(user.restaurant);
  const or = [{ customer: c._id }, ...(c.phone ? [{ customerPhone: c.phone }] : [])];
  const [orders, ledger, reviews, favourites] = await Promise.all([
    Order.find({ ...tenantFilter(user), $or: or }).sort({ createdAt: -1 }).limit(25).select('orderNo type status paymentStatus totals createdAt').lean(),
    LoyaltyTransaction.find({ customer: c._id }).sort({ createdAt: -1 }).limit(30).lean(),
    Review.find({ restaurant: user.restaurant, customer: c._id }).sort({ createdAt: -1 }).limit(10).lean(),
    OrderItem.aggregate([{ $match: { order: { $in: (await Order.find({ ...tenantFilter(user), $or: or }).select('_id').limit(200).lean()).map((o) => o._id) } } }, { $group: { _id: '$name', qty: { $sum: '$quantity' } } }, { $sort: { qty: -1 } }, { $limit: 5 }]),
  ]);
  return { customer: view(c, rules), orders, loyalty: ledger.map((l) => ({ _id: l._id, type: l.type, points: l.points, balanceAfter: l.balanceAfter, note: l.note, at: l.createdAt })), reviews: reviews.map((r) => ({ _id: r._id, kind: r.kind, rating: r.rating, comment: r.comment, at: r.createdAt })), favourites: favourites.map((f) => ({ name: f._id, quantity: f.qty })) };
}

export async function updateCustomer(user, id, body) {
  const c = await mine(user, id);
  if (c.anonymisedAt) throw ApiError.conflict('This customer was deleted');
  if (body.discountPercent !== undefined && ![ROLES.OWNER, ROLES.MANAGER, ROLES.SUPER_ADMIN].includes(user.role)) throw ApiError.forbidden('Only a manager can set a customer\'s own discount');
  for (const k of ['name', 'email', 'marketingConsent', 'discountPercent']) if (body[k] !== undefined) c[k] = body[k];
  if (body.birthday !== undefined) c.birthday = body.birthday ? new Date(`${body.birthday}T00:00:00Z`) : undefined;
  await c.save();
  const { rules } = await loyaltyRules(user.restaurant);
  return view(c, rules);
}

/** Right to be forgotten: personal details are wiped (also from the order records); amounts and dates stay for the books. */
export async function forgetCustomer(user, id) {
  if (![ROLES.OWNER, ROLES.SUPER_ADMIN].includes(user.role)) throw ApiError.forbidden('Only the owner can delete a customer\'s personal data');
  const c = await mine(user, id);
  await Order.updateMany({ restaurant: user.restaurant, $or: [{ customer: c._id }, ...(c.phone ? [{ customerPhone: c.phone }] : [])] }, { $unset: { customerName: 1, customerPhone: 1, deliveryAddress: 1 } });
  await Review.updateMany({ customer: c._id }, { $unset: { customer: 1, comment: 1 } });
  c.set({ name: 'Deleted customer', marketingConsent: false, anonymisedAt: new Date(), loyaltyPoints: 0, tier: 'none', discountPercent: 0 });
  c.phone = undefined; c.email = undefined; c.birthday = undefined;
  await c.save();
  return { deleted: true };
}

/** Who comes back: repeat rate, new vs returning in a period, spend by tier and the best customers. */
export async function analytics(user, q) {
  const { rules, timezone } = await loyaltyRules(user.restaurant);
  const from = zonedDayStart(q.from, timezone); const to = new Date(zonedDayStart(q.to, timezone).getTime() + 86400_000);
  const base = { restaurant: user.restaurant, anonymisedAt: null };
  const [totals, newInPeriod, activeInPeriod, tiers, top] = await Promise.all([
    Customer.aggregate([{ $match: base }, { $group: { _id: null, customers: { $sum: 1 }, repeat: { $sum: { $cond: [{ $gte: ['$totalOrders', 2] }, 1, 0] } }, withOrders: { $sum: { $cond: [{ $gte: ['$totalOrders', 1] }, 1, 0] } }, orders: { $sum: '$totalOrders' }, spent: { $sum: '$totalSpent' }, points: { $sum: '$loyaltyPoints' } } }]),
    Customer.countDocuments({ ...base, createdAt: { $gte: from, $lt: to } }),
    Customer.countDocuments({ ...base, lastVisitAt: { $gte: from, $lt: to } }),
    Customer.aggregate([{ $match: base }, { $group: { _id: '$tier', customers: { $sum: 1 }, spent: { $sum: '$totalSpent' } } }]),
    Customer.find({ ...base, totalOrders: { $gt: 0 } }).sort({ totalSpent: -1 }).limit(10).select('name phone totalOrders totalSpent tier lastVisitAt').lean(),
  ]);
  const t = totals[0] || { customers: 0, repeat: 0, withOrders: 0, orders: 0, spent: 0, points: 0 };
  return {
    customers: t.customers, withOrders: t.withOrders, repeatCustomers: t.repeat, repeatRate: t.withOrders ? Math.round((t.repeat / t.withOrders) * 1000) / 10 : 0,
    avgOrdersPerCustomer: t.withOrders ? Math.round((t.orders / t.withOrders) * 10) / 10 : 0, avgSpendPerCustomer: t.withOrders ? Math.round(t.spent / t.withOrders) : 0,
    newInPeriod, activeInPeriod, pointsOutstanding: t.points, pointsLiability: t.points * rules.pointValue,
    tiers: ['none', 'silver', 'gold', 'platinum'].map((name) => ({ name, customers: tiers.find((x) => x._id === name)?.customers || 0, spent: tiers.find((x) => x._id === name)?.spent || 0 })),
    top: top.map((c) => ({ _id: c._id, name: c.name, phone: c.phone, orders: c.totalOrders, spent: c.totalSpent, tier: c.tier, lastVisitAt: c.lastVisitAt })),
  };
}

// ---------------------------------------------------------------------------------------------
// Reviews
// ---------------------------------------------------------------------------------------------
/** A guest rates an order they were served (once), and optionally each dish; dish averages are recomputed from the reviews themselves. */
export async function submitReview({ session, table }, body) {
  const order = await Order.findOne({ _id: body.orderId, tableSession: session._id });
  if (!order) throw ApiError.notFound('Order not found');
  if (!['served', 'completed'].includes(order.status)) throw ApiError.conflict('You can rate an order once it has been served');
  const dishes = await OrderItem.find({ order: order._id }).select('menuItem').lean();
  const allowed = new Set(dishes.map((d) => String(d.menuItem)));
  const items = [...new Map((body.items || []).map((i) => [String(i.menuItem), i])).values()];
  if (items.some((i) => !allowed.has(String(i.menuItem)))) throw ApiError.badRequest('One of the rated dishes is not part of this order');
  const base = { restaurant: order.restaurant, branch: order.branch, order: order._id, customer: order.customer, tableNumber: table?.number };
  try { await Review.create({ ...base, kind: 'order', rating: body.rating, comment: body.comment || undefined }); }
  catch (err) { if (err.code === 11000) throw ApiError.conflict('You have already rated this order'); throw err; }
  if (items.length) await Review.insertMany(items.map((i) => ({ ...base, kind: 'item', menuItem: i.menuItem, rating: i.rating })), { ordered: false }).catch(() => {});
  await Promise.all(items.map((i) => refreshItemRating(i.menuItem)));
  if (body.rating <= 2) {
    notifyBranch({ restaurant: order.restaurant, branch: order.branch, type: 'low_rating', title: `Low rating (${body.rating}/5) - Table ${table?.number ?? ''}`.trim(), message: body.comment ? body.comment.slice(0, 120) : `Order ${order.orderNo}`, audienceRoles: ['manager', 'owner'], payload: { orderId: order._id } }).catch(() => {});
  }
  return { thanks: true };
}

export async function refreshItemRating(menuItem) {
  const [r] = await Review.aggregate([{ $match: { menuItem: new mongoose.Types.ObjectId(String(menuItem)), kind: 'item', isVisible: true } }, { $group: { _id: null, avg: { $avg: '$rating' }, count: { $sum: 1 } } }]);
  await MenuItem.updateOne({ _id: menuItem }, { rating: { avg: r ? Math.round(r.avg * 10) / 10 : 0, count: r?.count || 0 } });
}

export async function listReviews(user, q) {
  const { page, limit, skip } = parsePagination(q, { defaultLimit: 20 });
  const f = { ...tenantFilter(user, { branch: q.branch }), kind: q.kind || 'order' };
  if (q.rating) f.rating = q.rating;
  if (q.menuItem) f.menuItem = q.menuItem;
  const distMatch = { restaurant: user.restaurant, kind: f.kind, isVisible: true };
  if (f.branch) distMatch.branch = typeof f.branch === 'string' ? new mongoose.Types.ObjectId(f.branch) : f.branch;
  const [items, total, dist] = await Promise.all([
    Review.find(f).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('menuItem', 'name').populate('order', 'orderNo').lean(),
    Review.countDocuments(f),
    Review.aggregate([{ $match: distMatch }, { $group: { _id: '$rating', n: { $sum: 1 } } }]),
  ]);
  const count = dist.reduce((a, d) => a + d.n, 0);
  const avg = count ? Math.round((dist.reduce((a, d) => a + d._id * d.n, 0) / count) * 10) / 10 : 0;
  return { items: items.map((r) => ({ _id: r._id, kind: r.kind, rating: r.rating, comment: r.comment, tableNumber: r.tableNumber, menuItem: r.menuItem?.name, orderNo: r.order?.orderNo, isVisible: r.isVisible, at: r.createdAt })), meta: pageMeta(total, page, limit), summary: { average: avg, count, distribution: [5, 4, 3, 2, 1].map((n) => ({ rating: n, count: dist.find((d) => d._id === n)?.n || 0 })) } };
}

/** Hide an abusive review: it stops counting towards ratings. */
export async function setReviewVisible(user, id, isVisible) {
  const r = await Review.findOne({ _id: id, restaurant: user.restaurant });
  if (!r) throw ApiError.notFound('Review not found');
  r.isVisible = isVisible; await r.save();
  if (r.menuItem) await refreshItemRating(r.menuItem);
  return { isVisible };
}
