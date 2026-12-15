import { ORDER_STATUS, ORDER_TYPES, PERMISSIONS as P, ROLES } from '@rms/shared';
import { Order, OrderItem, ServiceRequest, Settings, Table } from '../models/index.js';
import { zonedDayStart } from './payment.service.js';
import { ApiError } from '../utils/ApiError.js';
import { tenantFilter } from '../utils/scope.js';
import { resolveBranch } from './scope.service.js';
import { createOrder, itemView, lineView, priceCart } from './order.service.js';
import { ensureSession, floorView } from './floor.service.js';
import { requestView } from './serviceRequest.service.js';
import { resolveMemberBenefit } from './loyalty.service.js';

/**
 * An order entered by staff: a waiter at a table, or a cashier at the counter (dine-in, takeaway, counter sale, delivery).
 * Prices, GST, coupons and discounts are all worked out here on the server, exactly as for a guest's order. Staff orders
 * are accepted immediately and go straight to the kitchen; payment is taken afterwards from the Billing / POS screen.
 */
export async function placeStaffOrder(user, body, idempotencyKey) {
  if (!idempotencyKey) throw ApiError.badRequest('Idempotency-Key header is required');
  const branch = await resolveBranch(user, body.branch);
  const type = body.type || 'dine_in';
  if (!ORDER_TYPES.includes(type)) throw ApiError.badRequest('Unknown order type');

  let table = null; let session = null;
  if (type === 'dine_in') {
    if (!body.tableId) throw ApiError.badRequest('Choose a table for a dine-in order');
    const t = await Table.findOne({ _id: body.tableId, branch: branch._id, ...tenantFilter(user) });
    if (!t) throw ApiError.notFound('Table not found');
    ({ session, table } = await ensureSession(t, { waiterId: user.role === ROLES.WAITER ? user._id : undefined }));
  } else if (type === 'delivery') {
    if (!body.customerName || !body.customerPhone || !body.deliveryAddress) throw ApiError.badRequest('Name, phone and address are needed for a delivery order');
  }

  let manualDiscount;
  if (body.discount) {
    if (!user.permissions.includes(P.DISCOUNTS_APPLY)) throw ApiError.forbidden('You are not allowed to give discounts');
    if (!body.discount.reason?.trim()) throw ApiError.badRequest('Give a reason for the discount');
    manualDiscount = { type: body.discount.type, value: body.discount.value, reason: body.discount.reason.trim() };
  }

  const benefit = await resolveMemberBenefit(branch.restaurant, body, manualDiscount);
  const { order, replay } = await createOrder({
    restaurantId: branch.restaurant, branchId: branch._id, table, session, type, source: user.role === ROLES.WAITER ? 'waiter' : 'pos',
    createdBy: user._id, assignedWaiter: session?.waiter || table?.assignedWaiter || (user.role === ROLES.WAITER ? user._id : undefined),
    manualDiscount: benefit.manualDiscount, redeem: benefit.redeem, key: `staff:${user._id}:${idempotencyKey}`,
  }, { ...body, paymentChoice: body.paymentChoice || 'pay_at_counter' });
  return { order, replay, tableNumber: table?.number };
}

/** Exact server-side totals for a staff cart (GST, coupon, manual discount, tip) so the cashier can show the guest the final amount. */
export async function quoteStaff(user, body) {
  const branch = await resolveBranch(user, body.branch);
  let manualDiscount;
  if (body.discount) {
    if (!user.permissions.includes(P.DISCOUNTS_APPLY)) throw ApiError.forbidden('You are not allowed to give discounts');
    manualDiscount = { type: body.discount.type, value: body.discount.value, reason: body.discount.reason || '' };
  }
  const benefit = await resolveMemberBenefit(branch.restaurant, body, manualDiscount);
  const { lines, totals, coupon, couponError, manualDiscount: applied } = await priceCart({ restaurant: { _id: branch.restaurant }, branch: { _id: branch._id } }, body, { strictCoupon: false, manualDiscount: benefit.manualDiscount });
  return { lines: lines.map(lineView), totals, coupon: coupon ? { code: coupon.code, discount: totals.discount } : null, couponError, manualDiscount: applied, member: benefit.member };
}

/** The signed-in waiter's service history for a day: what they served, how long food waited, which tables. */
export async function waiterHistory(user, { branch, date }) {
  const b = await resolveBranch(user, branch);
  const settings = await Settings.findOne({ restaurant: b.restaurant }).select('timezone').lean();
  const tz = settings?.timezone || 'Asia/Kolkata';
  const day = date || new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
  const from = zonedDayStart(day, tz);
  const to = new Date(from.getTime() + 24 * 3600_000);
  const orders = await Order.find({ branch: b._id, statusHistory: { $elemMatch: { status: ORDER_STATUS.SERVED, by: user._id, at: { $gte: from, $lt: to } } } })
    .sort({ servedAt: -1 }).limit(200).populate('table', 'number').lean();
  const rows = orders.map((o) => {
    const at = o.statusHistory.find((h) => h.status === ORDER_STATUS.SERVED && String(h.by) === String(user._id))?.at;
    const waitedMin = o.readyAt && at ? Math.max(0, Math.round((new Date(at) - new Date(o.readyAt)) / 60000)) : null;
    return { _id: o._id, orderNo: o.orderNo, type: o.type, tableNumber: o.table?.number, servedAt: at, waitedMin, total: o.totals?.grandTotal || 0 };
  });
  const waits = rows.map((r) => r.waitedMin).filter((m) => m != null);
  return { date: day, served: rows.length, tablesServed: new Set(rows.map((r) => r.tableNumber).filter((n) => n != null)).size, avgWaitMin: waits.length ? Math.round((waits.reduce((a, x) => a + x, 0) / waits.length) * 10) / 10 : null, orders: rows };
}

export async function orderForStaff(order) {
  const items = await OrderItem.find({ order: order._id }).sort({ createdAt: 1 }).lean();
  const o = order.toObject ? order.toObject() : order;
  return { ...o, items: items.map(itemView) };
}

// ---------------------------------------------------------------------------------------------
// Waiter dashboard
// ---------------------------------------------------------------------------------------------
/**
 * What a waiter sees: their tables, tables nobody has claimed, dishes waiting to be served and customers' requests.
 * `scope=all` shows every table of the branch (a captain or manager).
 */
export async function waiterOverview(user, { branch, scope = 'mine' }) {
  const b = await resolveBranch(user, branch);
  const all = await floorView(user, { branch: b._id });
  const me = String(user._id);
  const mine = (t) => String(t.assignedWaiter?._id || '') === me || String(t.session?.waiter?._id || '') === me;
  const unclaimed = (t) => !t.assignedWaiter && !t.session?.waiter;
  const tables = scope === 'all' ? all : all.filter((t) => mine(t) || (unclaimed(t) && (t.session || t.requests.length)));
  const visible = new Set(tables.map((t) => String(t._id)));

  const readyOrders = await Order.find({ branch: b._id, status: ORDER_STATUS.READY }).sort({ readyAt: 1 }).populate('table', 'number').lean();
  const items = await OrderItem.find({ order: { $in: readyOrders.map((o) => o._id) } }).lean();
  const ready = readyOrders
    .filter((o) => !o.table || visible.has(String(o.table._id)) || scope === 'all')
    .map((o) => ({ _id: o._id, orderNo: o.orderNo, type: o.type, tableNumber: o.table?.number, tableId: o.table?._id, readyAt: o.readyAt, customerName: o.customerName, items: items.filter((i) => String(i.order) === String(o._id)).map(itemView) }));

  const requests = (await ServiceRequest.find({ branch: b._id, status: { $in: ['open', 'acknowledged'] } }).sort({ createdAt: 1 }).populate('acknowledgedBy', 'name').lean())
    .filter((r) => scope === 'all' || visible.has(String(r.table)) || !all.find((t) => String(t._id) === String(r.table))?.assignedWaiter)
    .map(requestView);
  return { branch: b._id, serverNow: Date.now(), tables, ready, requests, counts: { ready: ready.length, requests: requests.length, mine: all.filter(mine).length } };
}
