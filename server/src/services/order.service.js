import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { ORDER_STATUS, ORDER_TRANSITIONS, PAYMENT_STATUS, PERMISSIONS as P, TABLE_STATUS } from '@rms/shared';
import { Customer, KitchenTicket, MenuItem, MenuVariant, Order, OrderItem, Review, Settings, Table, nextSequence } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { tenantFilter } from '../utils/scope.js';
import { parsePagination, pageMeta } from '../utils/pagination.js';
import { computeTip, computeTotals, unitPrice } from './pricing.service.js';
import { consumeCoupon, releaseCoupon, resolveCoupon } from './coupon.service.js';
import { emitBranch } from './realtime.service.js';
import { emitTo, rooms } from '../sockets/index.js';
import { resolveBranch } from './scope.service.js';
import { emitTicketsForOrder } from './kitchen.events.js';
import { notifyBranch } from './notification.service.js';
import { syncTableStatus } from './tableStatus.service.js';
import * as gateway from './gateway.service.js';
import { deductForOrder } from './inventory.service.js';
import { restoreRedeemedPoints, takeRedeemedPoints } from './loyalty.service.js';


const DEFAULT_SETTINGS = { currency: 'INR', timezone: 'Asia/Kolkata', taxRules: [], payment: { allowPayAtCounter: true, allowPayAfterDining: true, tipOptionsPercent: [0, 5, 10] }, orders: { autoAccept: true, requirePrepayment: false } };
export const loadSettings = async (restaurantId) => (await Settings.findOne({ restaurant: restaurantId }).lean()) || DEFAULT_SETTINGS;

export function paymentOptions(settings) {
  const pay = settings.payment || {};
  return [
    { key: 'pay_now', label: 'Pay online (UPI / Card / Net banking)', enabled: gateway.enabled() && pay.razorpayEnabled !== false, reason: !gateway.enabled() ? 'Online payment is not available' : pay.razorpayEnabled === false ? 'Online payment is switched off' : undefined, testMode: gateway.provider() === 'mock' },
    { key: 'pay_at_counter', label: 'Pay at counter', enabled: pay.allowPayAtCounter !== false },
    { key: 'pay_after_dining', label: 'Pay after dining', enabled: pay.allowPayAfterDining !== false },
  ];
}

const sum = (a) => a.reduce((x, y) => x + y, 0);

// ---------------------------------------------------------------------------------------------
// Pricing a cart (shared by quote + placeOrder)
// ---------------------------------------------------------------------------------------------
async function buildLines(table, input) {
  const ids = [...new Set(input.items.map((i) => String(i.menuItem)))];
  const items = await MenuItem.find({ _id: { $in: ids }, branch: table.branch._id ?? table.branch, isActive: true }).lean();
  const byId = new Map(items.map((i) => [String(i._id), i]));
  if (byId.size !== ids.length) throw ApiError.badRequest('Some items are no longer on the menu. Please refresh the menu.');
  const unavailable = items.filter((i) => !i.isAvailable).map((i) => i.name);
  if (unavailable.length) throw Object.assign(ApiError.conflict(`Sorry, ${unavailable.join(', ')} just went out of stock`), { code: 'OUT_OF_STOCK', details: { items: unavailable } });

  const variants = await MenuVariant.find({ menuItem: { $in: ids } }).lean();
  const vById = new Map(variants.map((v) => [String(v._id), v]));

  return input.items.map((inp) => {
    const item = byId.get(String(inp.menuItem));
    const own = variants.filter((v) => String(v.menuItem) === String(item._id));
    const sizes = own.filter((v) => v.kind === 'size');

    let size = null;
    if (inp.size) {
      const v = vById.get(String(inp.size));
      if (!v || v.kind !== 'size' || String(v.menuItem) !== String(item._id)) throw ApiError.badRequest(`Invalid size for ${item.name}`);
      if (!v.isAvailable) throw ApiError.conflict(`${item.name} (${v.name}) is not available`);
      size = v;
    } else if (sizes.length) {
      size = sizes.find((s) => s.isDefault && s.isAvailable);
      if (!size) throw ApiError.badRequest(`Please choose a size for ${item.name}`);
    }

    const addOnIds = [...new Set((inp.addOns || []).map(String))];
    const addOns = addOnIds.map((id) => {
      const v = vById.get(id);
      if (!v || v.kind !== 'addon' || String(v.menuItem) !== String(item._id)) throw ApiError.badRequest(`Invalid add-on for ${item.name}`);
      if (!v.isAvailable) throw ApiError.conflict(`${v.name} is not available`);
      return v;
    });

    const price = unitPrice(item, size, addOns);
    return {
      menuItem: item._id, name: item.name, nameHi: item.nameHi, taxCategory: item.taxCategory, station: item.station, prepTimeMin: item.prepTimeMin,
      size: size ? { variant: size._id, name: size.name, priceDelta: size.priceDelta } : undefined,
      addOns: addOns.map((a) => ({ variant: a._id, name: a.name, priceDelta: a.priceDelta })),
      quantity: inp.quantity, notes: inp.notes,
      unitBase: price.unitBase, unitPrice: price.unitPrice, offerSavings: price.offerSavings, lineTotal: price.unitPrice * inp.quantity,
    };
  });
}

export async function priceCart(table, input, { strictCoupon, manualDiscount }) {
  const settings = await loadSettings(table.restaurant._id ?? table.restaurant);
  const lines = await buildLines(table, input);
  const subtotal = sum(lines.map((l) => l.lineTotal));

  let coupon = null; let discount = 0; let couponError;
  if (input.couponCode) {
    try {
      const r = await resolveCoupon({
        restaurantId: table.restaurant._id ?? table.restaurant, branchId: table.branch._id ?? table.branch,
        code: input.couponCode, lines, subtotal, timezone: settings.timezone, phone: input.customerPhone,
      });
      coupon = r.coupon; discount = r.discount;
    } catch (e) {
      if (strictCoupon || e.status !== 400) throw e;
      couponError = e.message;
    }
  }
  let applied;
  if (manualDiscount) {
    if (coupon) throw ApiError.badRequest('Use either a coupon or a manual discount, not both');
    const { type, value, reason } = manualDiscount;
    if (type === 'percent' && value > (settings.pos?.maxDiscountPercent ?? 100)) throw ApiError.badRequest(`Discounts above ${settings.pos?.maxDiscountPercent}% are not allowed`);
    const amount = type === 'percent' ? Math.round((subtotal * value) / 100) : value;
    if (amount > subtotal) throw ApiError.badRequest('The discount is more than the order total');
    discount = amount;
    applied = { type, value, amount, reason };
  }
  const tip = computeTip(subtotal - discount, input.tip);
  const totals = computeTotals({ lines, taxRules: settings.taxRules, discount, tip });
  return { settings, lines, totals, coupon, couponError, manualDiscount: applied };
}

export const lineView = (l) => ({ menuItem: l.menuItem, name: l.name, size: l.size?.name, addOns: l.addOns.map((a) => a.name), quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.lineTotal, notes: l.notes });

export async function quote(table, input) {
  const { lines, totals, coupon, couponError } = await priceCart(table, input, { strictCoupon: false });
  return { lines: lines.map(lineView), totals, coupon: coupon ? { code: coupon.code, discount: totals.discount } : null, couponError };
}

// ---------------------------------------------------------------------------------------------
// Presentation
// ---------------------------------------------------------------------------------------------
export const itemView = (i) => ({ _id: i._id, menuItem: i.menuItem, name: i.name, size: i.size?.name, addOns: (i.addOns || []).map((a) => a.name), quantity: i.quantity, unitPrice: i.unitPrice, lineTotal: i.lineTotal, notes: i.notes, status: i.status });

export async function publicOrderView(orders) {
  const list = Array.isArray(orders) ? orders : [orders];
  const items = await OrderItem.find({ order: { $in: list.map((o) => o._id) } }).sort({ createdAt: 1 }).lean();
  const reviewed = new Set((await Review.find({ order: { $in: list.map((o) => o._id) }, kind: 'order' }).select('order').lean()).map((r) => String(r.order)));
  const by = new Map();
  for (const it of items) (by.get(String(it.order)) || by.set(String(it.order), []).get(String(it.order))).push(itemView(it));
  const view = list.map((o) => {
    const obj = o.toObject ? o.toObject() : o;
    return {
      _id: obj._id, orderNo: obj.orderNo, status: obj.status, paymentStatus: obj.paymentStatus, paymentChoice: obj.paymentChoice,
      items: by.get(String(obj._id)) || [], totals: obj.totals, coupon: obj.coupon?.code ? { code: obj.coupon.code, discount: obj.coupon.discount } : undefined,
      reviewed: reviewed.has(String(obj._id)), createdAt: obj.createdAt, estimatedReadyAt: obj.estimatedReadyAt, cancelReason: obj.cancelReason, specialInstructions: obj.specialInstructions,
      canCancel: [ORDER_STATUS.PLACED, ORDER_STATUS.CONFIRMED].includes(obj.status) && ![PAYMENT_STATUS.PAID, PAYMENT_STATUS.PARTIAL].includes(obj.paymentStatus),
    };
  });
  return Array.isArray(orders) ? view : view[0];
}

export function broadcast(order, event, extra = {}) {
  const payload = { eventId: crypto.randomUUID(), orderId: order._id, orderNo: order.orderNo, status: order.status, paymentStatus: order.paymentStatus, table: order.table, tableSession: order.tableSession, at: new Date().toISOString(), ...extra };
  emitBranch(order.branch, event, payload);
  if (order.tableSession) emitTo(rooms.session(order.tableSession), event, payload);
}

// ---------------------------------------------------------------------------------------------
// Placing an order
// ---------------------------------------------------------------------------------------------
export async function withTxn(fn) {
  const s = await mongoose.startSession();
  try {
    let out;
    await s.withTransaction(async () => { out = await fn(s); });
    return out;
  } finally { await s.endSession(); }
}

const istDay = (d = new Date(), tz = 'Asia/Kolkata') => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d).replaceAll('-', '');

/** Creates one KitchenTicket per station for the order. Must run inside the caller's transaction. */
async function createTickets(order, items, tableNumber, dbSession) {
  const stations = [...new Set(items.map((i) => i.station))];
  const seqs = await Promise.all(stations.map(() => nextSequence(`kds:${order.branch}`)));
  const tickets = stations.map((station, idx) => ({
    restaurant: order.restaurant, branch: order.branch, order: order._id, station, tableNumber, seq: seqs[idx],
    items: items.filter((i) => i.station === station).map((i) => ({ orderItem: i._id, name: i.name, nameHi: i.nameHi, quantity: i.quantity, size: i.size?.name, addOns: (i.addOns || []).map((a) => a.name), notes: i.notes })),
  }));
  await KitchenTicket.insertMany(tickets, { session: dbSession });
  return tickets;
}

/**
 * Creates an order, its items and (when released) its kitchen tickets in one transaction.
 * ctx: { restaurantId, branchId, table?, session?, type, source, createdBy?, assignedWaiter?, key, staff? }
 * Guests (source 'guest') follow the restaurant's payment options and may be held for prepayment; staff-entered orders
 * (waiter / POS) are accepted on the spot and go straight to the kitchen.
 */
export async function createOrder(ctx, input, { onDuplicate } = {}) {
  const { table, session, key } = ctx;
  const existing = await Order.findOne({ idempotencyKey: key });
  if (existing) return { order: existing, replay: true };

  const staff = ctx.source !== 'guest';
  const choice = input.paymentChoice || 'pay_at_counter';
  const priced = await priceCart({ restaurant: { _id: ctx.restaurantId }, branch: { _id: ctx.branchId } }, input, { strictCoupon: true, manualDiscount: ctx.manualDiscount });
  const { settings, lines, totals, coupon } = priced;
  let prepaid = false;
  if (!staff) {
    const opt = paymentOptions(settings).find((o) => o.key === choice);
    if (!opt?.enabled) throw ApiError.badRequest(opt?.reason || 'This payment option is not available');
    if (settings.orders?.requirePrepayment && choice !== 'pay_now') throw ApiError.badRequest('This restaurant requires online payment before ordering');
    prepaid = choice === 'pay_now';
  }
  const autoAccept = settings.orders?.autoAccept !== false;
  const release = staff || (!prepaid && autoAccept); // prepaid orders wait for verified payment (releasePaidOrder)
  const day = istDay(new Date(), settings.timezone);
  const seq = await nextSequence(`order:${ctx.branchId}:${day}`);
  const orderNo = `${day}-${String(seq).padStart(3, '0')}`;
  const maxPrep = Math.max(...lines.map((l) => l.prepTimeMin || 15));
  const now = new Date();

  let result;
  try {
    result = await withTxn(async (s) => {
      if (coupon && !(await consumeCoupon(coupon._id, s))) throw ApiError.conflict('This coupon has just reached its usage limit');
      const [order] = await Order.create([{
        restaurant: ctx.restaurantId, branch: ctx.branchId, orderNo, type: ctx.type || 'dine_in', table: table?._id, tableSession: session?._id,
        customerName: input.customerName, customerPhone: input.customerPhone, specialInstructions: input.specialInstructions, deliveryAddress: input.deliveryAddress,
        source: ctx.source, createdBy: ctx.createdBy, assignedWaiter: ctx.assignedWaiter,
        status: release ? ORDER_STATUS.CONFIRMED : ORDER_STATUS.PLACED,
        paymentStatus: prepaid ? PAYMENT_STATUS.PENDING : PAYMENT_STATUS.UNPAID, paymentMode: prepaid ? 'prepaid' : 'postpaid', paymentChoice: choice,
        releasedToKitchenAt: release ? now : undefined, estimatedReadyAt: new Date(now.getTime() + maxPrep * 60_000),
        statusHistory: [{ status: ORDER_STATUS.PLACED, at: now, by: ctx.createdBy }, ...(release ? [{ status: ORDER_STATUS.CONFIRMED, at: now, by: ctx.createdBy }] : [])],
        totals: { subtotal: totals.subtotal, offerSavings: totals.offerSavings, discount: totals.discount, taxes: totals.taxes, taxTotal: totals.taxTotal, taxIncluded: totals.taxIncluded, tip: totals.tip, grandTotal: totals.grandTotal },
        coupon: coupon ? { code: coupon.code, discount: totals.discount, id: coupon._id } : undefined,
        manualDiscount: priced.manualDiscount ? { ...priced.manualDiscount, by: ctx.createdBy } : undefined,
        idempotencyKey: key, customer: ctx.redeem?.customerId,
      }], { session: s });
      if (ctx.redeem) await takeRedeemedPoints(s, { restaurantId: ctx.restaurantId, customerId: ctx.redeem.customerId, points: ctx.redeem.points, amount: priced.manualDiscount.amount, orderId: order._id, by: ctx.createdBy });
      const items = await OrderItem.insertMany(lines.map((l) => ({
        restaurant: order.restaurant, branch: order.branch, order: order._id, menuItem: l.menuItem, name: l.name, nameHi: l.nameHi, size: l.size, addOns: l.addOns,
        quantity: l.quantity, unitPrice: l.unitPrice, lineTotal: l.lineTotal, taxCategory: l.taxCategory, notes: l.notes, station: l.station, status: 'placed',
      })), { session: s });
      if (release) await createTickets(order, items, table?.number, s);
      if (table) await Table.updateOne({ _id: table._id, status: { $in: [TABLE_STATUS.AVAILABLE, TABLE_STATUS.RESERVED, TABLE_STATUS.OCCUPIED] } }, { status: release ? TABLE_STATUS.PREPARING : TABLE_STATUS.OCCUPIED }, { session: s });
      return { order, items, release };
    });
  } catch (err) {
    if (err.code === 11000 && String(err.message).includes('idempotencyKey')) return { order: await Order.findOne({ idempotencyKey: key }), replay: true };
    throw err;
  }

  if (input.customerPhone) {
    Customer.updateOne({ restaurant: ctx.restaurantId, phone: input.customerPhone }, { $setOnInsert: { marketingConsent: false }, ...(input.customerName && { $set: { name: input.customerName } }) }, { upsert: true })
      .then(async () => { const c = await Customer.findOne({ restaurant: ctx.restaurantId, phone: input.customerPhone }).select('_id'); await Order.updateOne({ _id: result.order._id }, { customer: c._id }); })
      .catch(() => {});
  }
  broadcast(result.order, 'order:created', { tableNumber: table?.number, orderType: result.order.type, itemCount: sum(lines.map((l) => l.quantity)) });
  if (result.release) { emitTicketsForOrder(result.order._id, 'ticket:created').catch(() => {}); deductForOrder(result.order._id, 'confirmed'); }
  return { order: result.order, replay: false };
}

/** A guest placing an order from the table's QR page. */
export async function placeOrder({ table, session }, input, idempotencyKey) {
  return createOrder({
    restaurantId: table.restaurant._id, branchId: table.branch._id, table, session, type: 'dine_in', source: 'guest',
    assignedWaiter: session.waiter || table.assignedWaiter, key: `${session._id}:${idempotencyKey}`,
  }, input);
}

/** Tells the floor staff (and the assigned waiter, if any) that food is waiting to be served. */
export async function notifyFoodReady(order) {
  const table = await Table.findById(order.table).select('number').lean();
  return notifyBranch({
    restaurant: order.restaurant, branch: order.branch, type: 'food_ready',
    title: `Food ready - Table ${table?.number ?? ''}`.trim(), message: `Order #${order.orderNo} is ready to serve`,
    audienceRoles: ['waiter', 'manager', 'owner'], audienceUser: order.assignedWaiter,
    payload: { orderId: order._id, orderNo: order.orderNo, tableNumber: table?.number },
  });
}

/**
 * Derives the order status from its station tickets (inside the caller's transaction):
 * any ticket started -> preparing, every ticket ready -> ready. Returns the change, or null.
 */
export async function advanceOrderFromTickets(orderId, s, by) {
  const order = await Order.findById(orderId).session(s);
  if (!order || ![ORDER_STATUS.CONFIRMED, ORDER_STATUS.PREPARING, ORDER_STATUS.READY].includes(order.status)) return null;
  const tickets = await KitchenTicket.find({ order: orderId, status: { $ne: 'cancelled' } }).session(s);
  if (!tickets.length) return null;
  const allReady = tickets.every((t) => ['ready', 'served'].includes(t.status));
  const anyStarted = tickets.some((t) => t.status !== 'new');
  const target = allReady ? ORDER_STATUS.READY : anyStarted ? ORDER_STATUS.PREPARING : ORDER_STATUS.CONFIRMED;
  if (target === order.status) return null;
  const from = order.status;
  const now = new Date();
  // Going forward may skip a step (confirmed -> ready): record every step so the history stays complete.
  const path = [ORDER_STATUS.CONFIRMED, ORDER_STATUS.PREPARING, ORDER_STATUS.READY];
  const steps = path.indexOf(target) > path.indexOf(from) ? path.slice(path.indexOf(from) + 1, path.indexOf(target) + 1) : [target];
  for (const st of steps) order.statusHistory.push({ status: st, at: now, by });
  order.status = target;
  order.readyAt = target === ORDER_STATUS.READY ? now : undefined;
  await order.save({ session: s });
  return { from, to: target, orderId };
}

// ---------------------------------------------------------------------------------------------
// Lifecycle (staff + guest cancel)
// ---------------------------------------------------------------------------------------------
const NEEDS = {
  [ORDER_STATUS.CONFIRMED]: [P.ORDERS_UPDATE, P.KITCHEN_UPDATE],
  [ORDER_STATUS.PREPARING]: [P.KITCHEN_UPDATE],
  [ORDER_STATUS.READY]: [P.KITCHEN_UPDATE],
  [ORDER_STATUS.SERVED]: [P.SERVE_ORDERS],
  [ORDER_STATUS.COMPLETED]: [P.ORDERS_UPDATE],
  [ORDER_STATUS.CANCELLED]: [P.ORDERS_CANCEL],
};
const ITEM_STATUS = { preparing: 'preparing', ready: 'ready', served: 'served' };
const TICKET_STATUS = { preparing: 'preparing', ready: 'ready', served: 'served' };

async function loadOrder(user, id) {
  const order = await Order.findOne({ _id: id, ...tenantFilter(user) });
  if (!order) throw ApiError.notFound('Order not found');
  return order;
}

async function applyTransition(order, to, { by, reason, table }) {
  const now = new Date();
  let createdTickets = false;
  await withTxn(async (s) => {
    const fresh = await Order.findById(order._id).session(s);
    if (!ORDER_TRANSITIONS[fresh.status]?.includes(to)) throw ApiError.conflict(`Cannot change an order from "${fresh.status}" to "${to}"`);
    fresh.status = to;
    fresh.statusHistory.push({ status: to, at: now, by, reason });

    if (to === ORDER_STATUS.CONFIRMED && !fresh.releasedToKitchenAt) {
      const items = await OrderItem.find({ order: fresh._id, status: { $ne: 'cancelled' } }).session(s);
      await createTickets(fresh, items, table?.number, s);
      fresh.releasedToKitchenAt = now;
      createdTickets = true;
      await Table.updateOne({ _id: fresh.table }, { status: TABLE_STATUS.PREPARING }, { session: s });
    }
    if (ITEM_STATUS[to]) {
      await OrderItem.updateMany({ order: fresh._id, status: { $ne: 'cancelled' } }, { status: ITEM_STATUS[to] }, { session: s });
      await KitchenTicket.updateMany({ order: fresh._id, status: { $ne: 'cancelled' } }, { status: TICKET_STATUS[to], ...(to === 'preparing' && { startedAt: now }), ...(to === 'ready' && { readyAt: now }) }, { session: s });
    }
    if (to === ORDER_STATUS.READY) fresh.readyAt = now;
    if (to === ORDER_STATUS.SERVED) fresh.servedAt = now;
    if (to === ORDER_STATUS.CANCELLED) {
      fresh.cancelReason = reason;
      await OrderItem.updateMany({ order: fresh._id }, { status: 'cancelled' }, { session: s });
      await KitchenTicket.updateMany({ order: fresh._id }, { status: 'cancelled' }, { session: s });
      if (fresh.coupon?.id) await releaseCoupon(fresh.coupon.id, s);
      const stillActive = await Order.exists({ tableSession: fresh.tableSession, _id: { $ne: fresh._id }, status: { $nin: [ORDER_STATUS.CANCELLED, ORDER_STATUS.COMPLETED] } }).session(s);
      if (!stillActive) await Table.updateOne({ _id: fresh.table, status: { $in: [TABLE_STATUS.PREPARING, TABLE_STATUS.OCCUPIED] } }, { status: TABLE_STATUS.OCCUPIED }, { session: s });
    }
    await fresh.save({ session: s });
  });
  const updated = await Order.findById(order._id);
  broadcast(updated, `order:${to}`, { reason });
  broadcast(updated, 'order:updated');
  emitTicketsForOrder(updated._id, createdTickets ? 'ticket:created' : 'ticket:updated').catch(() => {});
  if (to === ORDER_STATUS.READY) notifyFoodReady(updated).catch(() => {});
  if (to === ORDER_STATUS.CANCELLED) restoreRedeemedPoints(updated._id).catch(() => {}); // points spent on a cancelled order go back
  if ([ORDER_STATUS.CONFIRMED, ORDER_STATUS.PREPARING, ORDER_STATUS.READY].includes(to)) deductForOrder(updated._id, to); // recipe stock, once per dish line
  if (updated.table) syncTableStatus(updated.table).catch(() => {});
  return updated;
}

export async function updateStatus(user, id, to, reason) {
  const order = await loadOrder(user, id);
  const needed = NEEDS[to];
  if (!needed) throw ApiError.badRequest('Unknown status');
  if (!needed.some((p) => user.permissions.includes(p))) throw ApiError.forbidden('You cannot move an order to this status');
  if (to === ORDER_STATUS.CANCELLED && !reason?.trim()) throw ApiError.badRequest('A cancellation reason is required');
  if (to === ORDER_STATUS.CONFIRMED && order.paymentMode === 'prepaid' && order.paymentStatus !== PAYMENT_STATUS.PAID) throw ApiError.conflict('Waiting for online payment confirmation');
  if (to === ORDER_STATUS.COMPLETED && ![PAYMENT_STATUS.PAID, PAYMENT_STATUS.PARTIALLY_REFUNDED].includes(order.paymentStatus)) throw ApiError.conflict('Record the payment before completing the order');
  const table = await Table.findById(order.table).select('number');
  return applyTransition(order, to, { by: user._id, reason: reason?.trim(), table });
}

export async function guestCancel({ session }, orderId, reason) {
  const order = await Order.findOne({ _id: orderId, tableSession: session._id });
  if (!order) throw ApiError.notFound('Order not found');
  if (![ORDER_STATUS.PLACED, ORDER_STATUS.CONFIRMED].includes(order.status) || [PAYMENT_STATUS.PAID, PAYMENT_STATUS.PARTIAL].includes(order.paymentStatus)) {
    throw ApiError.conflict('This order can no longer be cancelled. Please ask the staff.');
  }
  return applyTransition(order, ORDER_STATUS.CANCELLED, { reason: `Customer: ${reason?.trim() || 'cancelled by guest'}` });
}

// ---------------------------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------------------------
export const sessionOrders = (session) => Order.find({ tableSession: session._id }).sort({ createdAt: -1 });

export async function listOrders(user, q) {
  const b = await resolveBranch(user, q.branch);
  const { page, limit, skip } = parsePagination(q, { defaultLimit: 30 });
  const filter = { branch: b._id };
  if (q.status) filter.status = { $in: q.status.split(',') };
  if (q.table) filter.table = q.table;
  if (q.type) filter.type = { $in: q.type.split(',') };
  const [orders, total] = await Promise.all([
    Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('table', 'number').lean(),
    Order.countDocuments(filter),
  ]);
  const items = await OrderItem.find({ order: { $in: orders.map((o) => o._id) } }).lean();
  const by = new Map();
  for (const it of items) (by.get(String(it.order)) || by.set(String(it.order), []).get(String(it.order))).push(itemView(it));
  return { items: orders.map((o) => ({ ...o, items: by.get(String(o._id)) || [] })), meta: pageMeta(total, page, limit) };
}

export async function getOrder(user, id) {
  const order = await loadOrder(user, id);
  const full = await Order.findById(order._id).populate('table', 'number').lean();
  const items = await OrderItem.find({ order: order._id }).lean();
  return { ...full, items: items.map(itemView), tickets: await KitchenTicket.find({ order: order._id }).lean() };
}

// ---------------------------------------------------------------------------------------------
// Payment-driven lifecycle
// ---------------------------------------------------------------------------------------------
/**
 * A prepaid order reaches the kitchen only once it is fully paid by a verified payment. With auto-accept on this
 * confirms it (which creates the kitchen tickets); otherwise staff accept it as usual. Safe to call repeatedly.
 */
export async function releasePaidOrder(orderId) {
  const order = await Order.findById(orderId);
  if (!order || order.paymentMode !== 'prepaid' || order.status !== ORDER_STATUS.PLACED || order.releasedToKitchenAt || order.paymentStatus !== PAYMENT_STATUS.PAID) return null;
  const settings = await loadSettings(order.restaurant);
  if (settings.orders?.autoAccept === false) return null;
  const table = await Table.findById(order.table).select('number');
  try {
    return await applyTransition(order, ORDER_STATUS.CONFIRMED, { table });
  } catch (err) {
    if (err.status === 409) return null; // someone else (a second webhook, staff) got there first
    throw err;
  }
}

/** Cancels an order on the system's behalf (for example a prepaid order nobody paid). */
export async function systemCancel(orderId, reason) {
  const order = await Order.findById(orderId);
  if (!order || order.status !== ORDER_STATUS.PLACED || order.paymentStatus === PAYMENT_STATUS.PAID || (order.totals?.paid || 0) > 0) return null;
  return applyTransition(order, ORDER_STATUS.CANCELLED, { reason });
}
