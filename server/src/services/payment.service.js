import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { formatMoney, ORDER_STATUS, PAYMENT_METHODS, PAYMENT_STATUS } from '@rms/shared';
import { Order, Payment, Refund, Restaurant, Settings, Table } from '../models/index.js';
import { logger } from '../config/logger.js';
import { ApiError } from '../utils/ApiError.js';
import { canAccessBranch, tenantFilter } from '../utils/scope.js';
import { pageMeta, parsePagination } from '../utils/pagination.js';
import { emitTo, rooms } from '../sockets/index.js';
import { emitBranch } from './realtime.service.js';
import { notifyBranch } from './notification.service.js';
import { broadcast, loadSettings, releasePaidOrder, systemCancel, withTxn } from './order.service.js';
import { resolveBranch } from './scope.service.js';
import * as gateway from './gateway.service.js';
import { autoInvoiceOrders } from './invoice.service.js';
import { awardForOrder } from './loyalty.service.js';
import { assertCanTakeCash, openRegisterFor } from './registerStamp.service.js';

const OPEN = ['created', 'pending'];
const MIN_ONLINE = 100; // Razorpay's minimum is 1 rupee
const INTENT_TTL_MS = 30 * 60_000;
const sum = (a) => a.reduce((x, y) => x + y, 0);
export const outstanding = (o) => Math.max(0, (o.totals?.grandTotal || 0) - (o.totals?.paid || 0));
export const MANUAL_METHODS = PAYMENT_METHODS.filter((m) => !['pay_at_counter', 'pay_after_dining'].includes(m)).concat('other');

/** Spreads an amount over orders, oldest first, never beyond what each order still owes. */
export function allocateOldestFirst(orders, amount) {
  let left = amount;
  const out = [];
  for (const o of [...orders].sort((a, b) => a.createdAt - b.createdAt)) {
    if (left <= 0) break;
    const take = Math.min(left, outstanding(o));
    if (take > 0) { out.push({ order: o._id, amount: take }); left -= take; }
  }
  return { allocations: out, unallocated: left };
}

function emitPayment(event, p, extra = {}) {
  const payload = { eventId: crypto.randomUUID(), paymentId: p._id, amount: p.amount, status: p.status, orderIds: p.allocations.map((a) => a.order), tableSession: p.tableSession, at: new Date().toISOString(), ...extra };
  emitBranch(p.branch, event, payload);
  if (p.tableSession) emitTo(rooms.session(p.tableSession), event, payload);
}

// ---------------------------------------------------------------------------------------------
// Guest: what is owed
// ---------------------------------------------------------------------------------------------
export async function guestBill(session) {
  const orders = await Order.find({ tableSession: session._id, status: { $ne: ORDER_STATUS.CANCELLED } }).sort({ createdAt: 1 }).lean();
  const rows = orders.map((o) => ({
    _id: o._id, orderNo: o.orderNo, status: o.status, paymentStatus: o.paymentStatus, grandTotal: o.totals.grandTotal, paid: o.totals.paid || 0, outstanding: outstanding(o), invoice: o.invoice,
  }));
  return { orders: rows, grandTotal: sum(rows.map((r) => r.grandTotal)), paid: sum(rows.map((r) => r.paid)), outstanding: sum(rows.map((r) => r.outstanding)) };
}

// ---------------------------------------------------------------------------------------------
// Online payment intents
// ---------------------------------------------------------------------------------------------
const intentView = async (p) => {
  const [restaurant, orders] = await Promise.all([Restaurant.findById(p.restaurant).select('name').lean(), Order.find({ _id: { $in: p.allocations.map((a) => a.order) } }).select('orderNo').lean()]);
  return {
    paymentId: p._id, provider: p.provider, keyId: gateway.keyId(), gatewayOrderId: p.providerOrderId, amount: p.amount, currency: p.currency,
    name: restaurant?.name, description: `Order ${orders.map((o) => `#${o.orderNo}`).join(', ')}`, status: p.status, testMode: p.provider === 'mock',
  };
};

/**
 * Creates (or re-uses) a gateway order for what the guest wants to pay now: everything outstanding on the table,
 * chosen orders, or a part of it (split bill / partial payment). The amount is always computed here from the stored
 * order totals - the browser can only choose how much of the outstanding balance to pay, never a price.
 */
export async function createIntent({ table, session }, input, idempotencyKey) {
  if (!gateway.enabled()) throw ApiError.conflict('Online payment is not available');
  const settings = await loadSettings(table.restaurant._id ?? table.restaurant);
  if (settings.payment?.razorpayEnabled === false) throw ApiError.conflict('Online payment is switched off for this restaurant');

  const key = idempotencyKey ? `intent:${session._id}:${idempotencyKey}` : undefined;
  if (key) {
    const existing = await Payment.findOne({ idempotencyKey: key });
    if (existing) return intentView(existing);
  }

  let orders = await Order.find({ tableSession: session._id, status: { $ne: ORDER_STATUS.CANCELLED } }).sort({ createdAt: 1 });
  if (input.orderIds?.length) {
    const wanted = new Set(input.orderIds.map(String));
    orders = orders.filter((o) => wanted.has(String(o._id)));
    if (orders.length !== wanted.size) throw ApiError.notFound('Order not found');
  }
  orders = orders.filter((o) => outstanding(o) > 0);
  const owed = sum(orders.map(outstanding));
  if (!owed) throw ApiError.badRequest('There is nothing left to pay');
  const amount = input.amount ?? owed;
  if (!Number.isInteger(amount) || amount > owed) throw ApiError.badRequest(`You can pay at most ${formatMoney(owed)} right now`);
  if (amount < MIN_ONLINE && amount !== owed) throw ApiError.badRequest('The smallest online payment is ₹1');
  if (owed < MIN_ONLINE) throw ApiError.badRequest('This amount is too small to pay online. Please pay at the counter.');
  const { allocations } = allocateOldestFirst(orders, amount);

  // Same request again (page reload, second tap): hand back the open attempt rather than creating a second one.
  const open = await Payment.find({ tableSession: session._id, status: { $in: OPEN }, createdAt: { $gt: new Date(Date.now() - INTENT_TTL_MS) } });
  const same = open.find((p) => p.provider === gateway.provider() && p.amount === amount && p.allocations.length === allocations.length && p.allocations.every((a, i) => String(a.order) === String(allocations[i].order) && a.amount === allocations[i].amount));
  if (same) return intentView(same);
  // A different amount replaces the old attempt. (If the guest still pays the old one, capture() credits it safely.)
  if (open.length) await Payment.updateMany({ _id: { $in: open.map((p) => p._id) } }, { status: 'failed', failureReason: 'Replaced by a newer payment attempt' });

  const id = new mongoose.Types.ObjectId();
  const g = await gateway.createOrder({ amount, receipt: `pay_${id}`, notes: { tableSession: String(session._id), orders: orders.map((o) => o.orderNo).join(',').slice(0, 250) } });
  let payment;
  try {
    payment = await Payment.create({
      _id: id, restaurant: table.restaurant._id ?? table.restaurant, branch: table.branch._id ?? table.branch, order: allocations[0].order, allocations, tableSession: session._id,
      amount, provider: gateway.provider(), providerOrderId: g.id, status: 'created', method: 'razorpay', idempotencyKey: key,
    });
  } catch (err) {
    if (err.code === 11000 && key) return intentView(await Payment.findOne({ idempotencyKey: key }));
    throw err;
  }
  // A prepaid order that earlier failed shows "pending" again while a new attempt is open.
  await Order.updateMany({ _id: { $in: allocations.map((a) => a.order) }, paymentMode: 'prepaid', paymentStatus: { $in: [PAYMENT_STATUS.UNPAID, PAYMENT_STATUS.FAILED] } }, { paymentStatus: PAYMENT_STATUS.PENDING });
  return intentView(payment);
}

// ---------------------------------------------------------------------------------------------
// Capturing (one code path for: browser callback, webhook, recovery job)
// ---------------------------------------------------------------------------------------------
/** Credits `allocations` to their orders inside the caller's transaction. Returns the money that had nowhere to go. */
async function applyAllocations(payment, s) {
  let excess = 0;
  const newlyPaid = [];
  for (const a of payment.allocations) {
    const o = await Order.findById(a.order).session(s);
    const room = o && o.status !== ORDER_STATUS.CANCELLED ? outstanding(o) : 0;
    const apply = Math.max(0, Math.min(a.amount, room));
    a.applied = apply;
    excess += a.amount - apply;
    if (!apply) continue;
    o.totals.paid = (o.totals.paid || 0) + apply;
    const fully = o.totals.paid >= o.totals.grandTotal;
    o.paymentStatus = fully ? PAYMENT_STATUS.PAID : PAYMENT_STATUS.PARTIAL;
    await o.save({ session: s });
    if (fully) newlyPaid.push(o._id);
  }
  payment.excess = excess;
  return { newlyPaid };
}

async function afterCapture(payment, newlyPaid) {
  const orderIds = payment.allocations.filter((a) => a.applied > 0).map((a) => a.order);
  const [orders, table] = await Promise.all([Order.find({ _id: { $in: orderIds } }), payment.allocations[0] ? Order.findById(payment.allocations[0].order).select('table').then((o) => o && Table.findById(o.table).select('number').lean()) : null]);
  // Prepaid orders go to the kitchen only now that payment is verified.
  for (const o of orders) await releasePaidOrder(o._id).catch((err) => logger.error({ err, order: String(o._id) }, 'release after payment failed'));
  let invoiceIds = [];
  if (newlyPaid.length) invoiceIds = await autoInvoiceOrders(newlyPaid).catch((err) => { logger.error({ err }, 'auto invoice failed'); return []; });
  for (const id of newlyPaid) await awardForOrder(id); // loyalty points: once per order, never fails the payment
  for (const o of await Order.find({ _id: { $in: orderIds } })) broadcast(o, 'order:updated');
  emitPayment('payment:success', payment, { tableNumber: table?.number, invoiceIds, excess: payment.excess });
  await notifyBranch({
    restaurant: payment.restaurant, branch: payment.branch, type: 'payment_received', title: `Payment received${table ? ` - Table ${table.number}` : ''}`,
    message: `${formatMoney(payment.amount)} received (${payment.provider === 'manual' ? payment.method.replace('_', ' ') : payment.gatewayMethod || 'online'})`,
    audienceRoles: ['cashier', 'manager', 'owner'], payload: { paymentId: payment._id, orderIds, amount: payment.amount },
  });
  if (payment.excess > 0) {
    await notifyBranch({
      restaurant: payment.restaurant, branch: payment.branch, type: 'payment_excess', title: 'Refund needed - payment received after the bill was settled',
      message: `${formatMoney(payment.excess)} was paid on an order that no longer needed it. Please refund it.`, audienceRoles: ['manager', 'owner'], payload: { paymentId: payment._id },
    });
  }
  return invoiceIds;
}

/**
 * Marks an online payment captured and credits the orders. Safe to call any number of times and from any number of
 * places at once: only the first call changes anything.
 */
export async function capturePayment(paymentId, { providerPaymentId, signature, gatewayMethod, amount }) {
  let result = { already: true };
  let newlyPaid = [];
  try {
    await withTxn(async (s) => {
      result = { already: true }; newlyPaid = []; // the transaction body can be retried
      const p = await Payment.findById(paymentId).session(s);
      if (!p) throw ApiError.notFound('Payment not found');
      if (['captured', 'refunded', 'partially_refunded'].includes(p.status)) {
        if (p.providerPaymentId && providerPaymentId && p.providerPaymentId !== providerPaymentId) throw ApiError.conflict('This payment order was already paid with a different payment');
        return;
      }
      if (amount != null && amount !== p.amount) {
        p.failureReason = `Amount mismatch: gateway reported ${amount}, expected ${p.amount}`;
        await p.save({ session: s });
        throw Object.assign(ApiError.conflict('The paid amount does not match the order'), { code: 'AMOUNT_MISMATCH' });
      }
      p.status = 'captured';
      p.providerPaymentId = providerPaymentId;
      p.providerSignature = signature;
      p.gatewayMethod = gatewayMethod || p.gatewayMethod;
      p.failureReason = undefined;
      p.capturedAt = new Date();
      ({ newlyPaid } = await applyAllocations(p, s));
      await p.save({ session: s });
      result = { already: false };
    });
  } catch (err) {
    if (err.code === 11000) throw ApiError.conflict('This gateway payment is already linked to another payment');
    if (err.code === 'AMOUNT_MISMATCH') logger.error({ paymentId }, 'payment amount mismatch - not credited');
    throw err;
  }
  const payment = await Payment.findById(paymentId);
  if (!result.already) result.invoiceIds = await afterCapture(payment, newlyPaid);
  return { payment, ...result };
}

/** The browser reports a finished Razorpay Checkout. The signature proves the gateway (not the browser) vouches for it. */
export async function verifyGuestPayment(session, { gatewayOrderId, paymentId, signature }) {
  const payment = await Payment.findOne({ providerOrderId: gatewayOrderId, tableSession: session._id });
  if (!payment) throw ApiError.notFound('Payment not found');
  if (!gateway.verifyPaymentSignature({ orderId: gatewayOrderId, paymentId, signature })) {
    logger.warn({ payment: String(payment._id) }, 'payment signature verification failed');
    throw Object.assign(ApiError.badRequest('We could not verify this payment. If money was deducted it will be reconciled automatically.'), { code: 'SIGNATURE_INVALID' });
  }
  const r = await capturePayment(payment._id, { providerPaymentId: paymentId, signature, gatewayMethod: undefined });
  if (!r.payment.gatewayMethod) learnGatewayMethod(payment._id, gatewayOrderId); // for the invoice: was it UPI, card ...?
  return r;
}

export async function failPayment(paymentId, reason, { onlyIfSession } = {}) {
  const filter = { _id: paymentId, status: { $in: OPEN } };
  if (onlyIfSession) filter.tableSession = onlyIfSession;
  const p = await Payment.findOneAndUpdate(filter, { status: 'failed', failureReason: String(reason || 'Payment failed').slice(0, 200) }, { returnDocument: 'after' });
  if (!p) return null;
  await Order.updateMany({ _id: { $in: p.allocations.map((a) => a.order) }, paymentMode: 'prepaid', paymentStatus: PAYMENT_STATUS.PENDING, 'totals.paid': 0 }, { paymentStatus: PAYMENT_STATUS.FAILED });
  emitPayment('payment:failed', p, { reason: p.failureReason });
  await notifyBranch({ restaurant: p.restaurant, branch: p.branch, type: 'payment_failed', title: 'Online payment failed', message: p.failureReason, audienceRoles: ['cashier', 'manager', 'owner'], payload: { paymentId: p._id } });
  return p;
}

export async function paymentForGuest(session, id) {
  const p = await Payment.findOne({ _id: id, tableSession: session._id }).lean();
  if (!p) throw ApiError.notFound('Payment not found');
  return { paymentId: p._id, status: p.status, amount: p.amount, failureReason: p.failureReason, orderIds: p.allocations.map((a) => a.order) };
}

// ---------------------------------------------------------------------------------------------
// Webhooks
// ---------------------------------------------------------------------------------------------
export async function handleGatewayEvent(body) {
  const type = body?.event;
  const pay = body?.payload?.payment?.entity;
  if (['payment.captured', 'order.paid'].includes(type) && pay) {
    const p = await Payment.findOne({ providerOrderId: pay.order_id });
    if (!p) return 'ignored';
    await capturePayment(p._id, { providerPaymentId: pay.id, gatewayMethod: pay.method, amount: pay.amount });
    return 'captured';
  }
  if (type === 'payment.failed' && pay) {
    const p = await Payment.findOne({ providerOrderId: pay.order_id });
    if (!p) return 'ignored';
    await failPayment(p._id, pay.error_description || 'Payment failed');
    return 'failed';
  }
  return null; // refund events are handled by the refund service
}

// ---------------------------------------------------------------------------------------------
// Payments taken by staff (cash, card machine, UPI shown at the counter)
// ---------------------------------------------------------------------------------------------
export async function recordPayment(user, input, idempotencyKey) {
  const key = idempotencyKey ? `manual:${user.restaurant}:${idempotencyKey}` : undefined;
  if (key) { const existing = await Payment.findOne({ idempotencyKey: key }); if (existing) return { payment: existing, replay: true }; }

  const orders = await Order.find({ _id: { $in: input.orderIds }, ...tenantFilter(user) });
  if (orders.length !== new Set(input.orderIds.map(String)).size) throw ApiError.notFound('Order not found');
  const branchIds = new Set(orders.map((o) => String(o.branch)));
  if (branchIds.size !== 1) throw ApiError.badRequest('Choose orders from a single branch');
  if (!canAccessBranch(user, orders[0].branch)) throw ApiError.forbidden('You do not have access to this branch');
  if (orders.some((o) => o.status === ORDER_STATUS.CANCELLED)) throw ApiError.conflict('A cancelled order cannot be paid');

  await assertCanTakeCash(user, orders[0].branch, input.method);
  const register = await openRegisterFor(user, orders[0].branch);
  const owed = sum(orders.map(outstanding));
  if (!owed) throw ApiError.conflict('These orders are already fully paid');
  const amount = input.amount ?? owed;
  if (!Number.isInteger(amount) || amount < 1) throw ApiError.badRequest('Enter a valid amount');
  if (amount > owed) throw ApiError.badRequest(`The amount is more than the ${formatMoney(owed)} still due`);
  const { allocations } = allocateOldestFirst(orders, amount);

  let payment; let newlyPaid = [];
  try {
    await withTxn(async (s) => {
      newlyPaid = [];
      [payment] = await Payment.create([{
        restaurant: orders[0].restaurant, branch: orders[0].branch, order: allocations[0].order, allocations, tableSession: orders[0].tableSession,
        amount, provider: 'manual', method: input.method, reference: input.reference, status: 'captured', capturedAt: new Date(), receivedBy: user._id, register: register?._id, idempotencyKey: key,
      }], { session: s });
      ({ newlyPaid } = await applyAllocations(payment, s));
      await payment.save({ session: s });
    });
  } catch (err) {
    if (err.code === 11000 && key) return { payment: await Payment.findOne({ idempotencyKey: key }), replay: true };
    throw err;
  }
  payment = await Payment.findById(payment._id);
  payment.invoiceIds = await afterCapture(payment, newlyPaid);
  return { payment, replay: false, invoiceIds: payment.invoiceIds };
}

// ---------------------------------------------------------------------------------------------
// Lists, reconciliation, recovery
// ---------------------------------------------------------------------------------------------
export async function listPayments(user, q) {
  const branch = await resolveBranch(user, q.branch);
  const { page, limit, skip } = parsePagination(q, { defaultLimit: 30 });
  const filter = { branch: branch._id };
  if (q.status) filter.status = q.status;
  if (q.method) filter.method = q.method;
  if (q.from || q.to) filter.createdAt = { ...(q.from && { $gte: new Date(q.from) }), ...(q.to && { $lte: new Date(q.to) }) };
  const [items, total] = await Promise.all([Payment.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('receivedBy', 'name').lean(), Payment.countDocuments(filter)]);
  const orders = await Order.find({ _id: { $in: items.flatMap((p) => p.allocations.map((a) => a.order)) } }).select('orderNo table').populate('table', 'number').lean();
  const byId = new Map(orders.map((o) => [String(o._id), o]));
  return {
    items: items.map((p) => ({ ...p, orders: p.allocations.map((a) => ({ _id: a.order, orderNo: byId.get(String(a.order))?.orderNo, table: byId.get(String(a.order))?.table?.number, applied: a.applied })) })),
    meta: pageMeta(total, page, limit),
  };
}

function tzOffsetMin(date, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(date).map((x) => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - date.getTime()) / 60000;
}
/** Start of a local calendar day (YYYY-MM-DD) in the restaurant's time zone, as a UTC instant. */
export function zonedDayStart(day, tz) {
  const [y, m, d] = day.split('-').map(Number);
  const guess = new Date(Date.UTC(y, m - 1, d));
  return new Date(guess.getTime() - tzOffsetMin(guess, tz) * 60000);
}

export async function reconciliation(user, q) {
  const branch = await resolveBranch(user, q.branch);
  const settings = await Settings.findOne({ restaurant: branch.restaurant }).lean();
  const tz = settings?.timezone || 'Asia/Kolkata';
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
  const from = zonedDayStart(q.from || today, tz);
  const to = new Date(zonedDayStart(q.to || q.from || today, tz).getTime() + 24 * 3600_000);
  const range = { branch: branch._id, capturedAt: { $gte: from, $lt: to } };

  const [byMethod, refunds, openOld, withExcess, cancelledPaid, unreconciled] = await Promise.all([
    Payment.aggregate([{ $match: { ...range, status: { $in: ['captured', 'refunded', 'partially_refunded'] } } }, { $group: { _id: { provider: '$provider', method: { $ifNull: ['$gatewayMethod', '$method'] } }, count: { $sum: 1 }, amount: { $sum: '$amount' }, refunded: { $sum: '$refundedAmount' } } }, { $sort: { amount: -1 } }]),
    Refund.aggregate([{ $match: { branch: branch._id, createdAt: { $gte: from, $lt: to }, status: 'processed' } }, { $group: { _id: null, count: { $sum: 1 }, amount: { $sum: '$amount' } } }]),
    Payment.find({ branch: branch._id, status: { $in: OPEN }, createdAt: { $lt: new Date(Date.now() - INTENT_TTL_MS) } }).select('amount providerOrderId createdAt status').limit(50).lean(),
    Payment.find({ branch: branch._id, $expr: { $gt: ['$excess', { $ifNull: ['$excessRefunded', 0] }] } }).select('amount excess excessRefunded providerPaymentId capturedAt').limit(50).lean(),
    Order.find({ branch: branch._id, status: ORDER_STATUS.CANCELLED, $expr: { $gt: ['$totals.paid', '$totals.refunded'] } }).select('orderNo totals.paid totals.refunded').limit(50).lean(),
    Payment.countDocuments({ ...range, status: { $in: ['captured', 'partially_refunded'] }, reconciledAt: null }),
  ]);
  const gross = sum(byMethod.map((m) => m.amount));
  const online = sum(byMethod.filter((m) => m._id.provider !== 'manual').map((m) => m.amount));
  const refunded = refunds[0]?.amount || 0;
  return {
    branch: { _id: branch._id, name: branch.name }, from, to, timezone: tz,
    totals: { gross, online, offline: gross - online, refunded, net: gross - refunded, payments: sum(byMethod.map((m) => m.count)), unreconciled },
    byMethod: byMethod.map((m) => ({ provider: m._id.provider, method: m._id.method, count: m.count, amount: m.amount, refunded: m.refunded })),
    issues: {
      staleOnlineAttempts: openOld.map((p) => ({ ...p, why: 'Online payment started but never confirmed' })),
      refundsDue: [
        ...withExcess.map((p) => ({ kind: 'excess', paymentId: p._id, amount: p.excess - (p.excessRefunded || 0), why: 'Paid after the bill was already settled' })),
        ...cancelledPaid.map((o) => ({ kind: 'cancelled', orderId: o._id, orderNo: o.orderNo, amount: (o.totals.paid || 0) - (o.totals.refunded || 0), why: 'Order cancelled after payment' })),
      ],
    },
  };
}

export async function markReconciled(user, ids) {
  const payments = await Payment.find({ _id: { $in: ids }, ...tenantFilter(user), status: { $in: ['captured', 'partially_refunded', 'refunded'] } }).select('branch');
  const ok = payments.filter((p) => canAccessBranch(user, p.branch)).map((p) => p._id);
  const r = await Payment.updateMany({ _id: { $in: ok } }, { reconciledAt: new Date() });
  return { reconciled: r.modifiedCount };
}

/** Background safety net: picks up payments whose webhook / browser callback never arrived and tidies abandoned attempts. */
export async function recoverPendingPayments(now = new Date()) {
  const stats = { recovered: 0, expired: 0, cancelledOrders: 0 };
  const open = await Payment.find({ status: { $in: OPEN }, provider: { $ne: 'manual' }, createdAt: { $lt: new Date(now - 3 * 60_000), $gt: new Date(now - 48 * 3600_000) } }).limit(100);
  for (const p of open) {
    try {
      const found = await gateway.orderPayments(p.providerOrderId);
      const paid = found.find((x) => x.status === 'captured' || x.status === 'paid');
      if (paid) { await capturePayment(p._id, { providerPaymentId: paid.id, gatewayMethod: paid.method, amount: paid.amount }); stats.recovered += 1; continue; }
      if (now - p.createdAt > INTENT_TTL_MS) { await failPayment(p._id, 'Payment was not completed in time'); stats.expired += 1; }
    } catch (err) {
      logger.warn({ err: err.message, payment: String(p._id) }, 'pending payment check failed');
    }
  }
  // Prepaid orders that were never paid must not sit on the table forever.
  const stale = await Order.find({
    paymentMode: 'prepaid', status: ORDER_STATUS.PLACED, releasedToKitchenAt: null, paymentStatus: { $in: [PAYMENT_STATUS.PENDING, PAYMENT_STATUS.FAILED] }, 'totals.paid': 0, createdAt: { $lt: new Date(now - INTENT_TTL_MS) },
  }).select('_id').limit(100).lean();
  for (const o of stale) {
    if (await Payment.exists({ allocations: { $elemMatch: { order: o._id } }, status: { $in: ['captured', ...OPEN] }, createdAt: { $gt: new Date(now - 5 * 60_000) } })) continue; // an attempt is in flight
    await systemCancel(o._id, 'Online payment was not completed').then(() => { stats.cancelledOrders += 1; }).catch((err) => logger.warn({ err: err.message }, 'could not cancel unpaid order'));
  }
  return stats;
}

export function startPaymentRecoveryJob(intervalMs = 60_000) {
  const t = setInterval(() => recoverPendingPayments().catch((err) => logger.error({ err }, 'payment recovery failed')), intervalMs);
  t.unref();
  return t;
}

/** The browser callback does not say how the customer paid; ask the gateway in the background so the invoice can show it. */
function learnGatewayMethod(paymentId, gatewayOrderId) {
  gateway.orderPayments(gatewayOrderId)
    .then((list) => { const m = list.find((x) => ['captured', 'paid'].includes(x.status))?.method; return m && Payment.updateOne({ _id: paymentId, gatewayMethod: null }, { gatewayMethod: m }); })
    .catch(() => {});
}
