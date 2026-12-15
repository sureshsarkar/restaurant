import crypto from 'node:crypto';
import { formatMoney, PAYMENT_STATUS } from '@rms/shared';
import { Order, Payment, Refund } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { canAccessBranch, tenantFilter } from '../utils/scope.js';
import { pageMeta, parsePagination } from '../utils/pagination.js';
import { emitBranch } from './realtime.service.js';
import { notifyBranch } from './notification.service.js';
import { broadcast, withTxn } from './order.service.js';
import { resolveBranch } from './scope.service.js';
import * as gateway from './gateway.service.js';
import { createCreditNote } from './invoice.service.js';
import { openRegisterFor } from './registerStamp.service.js';

const REFUNDABLE = ['captured', 'partially_refunded'];

/** How much of a payment can still be given back, and where it sits (orders, and money not tied to any order). */
function plan(payment, amount, orderId) {
  const left = payment.amount - payment.refundedAmount;
  if (amount > left) throw ApiError.badRequest(`Only ${formatMoney(left)} of this payment can still be refunded`);
  const excessLeft = Math.max(0, (payment.excess || 0) - (payment.excessRefunded || 0));
  let need = amount;
  const splits = [];
  let excessPart = 0;
  if (!orderId) { excessPart = Math.min(excessLeft, need); need -= excessPart; }
  for (const a of payment.allocations) {
    if (!need) break;
    if (orderId && String(a.order) !== String(orderId)) continue;
    const room = (a.applied || 0) - (a.refunded || 0);
    const take = Math.min(room, need);
    if (take > 0) { splits.push({ order: a.order, amount: take }); need -= take; }
  }
  if (need) throw ApiError.badRequest(orderId ? 'That order has less than this amount left to refund' : `Only ${formatMoney(amount - need)} can be refunded this way`);
  return { splits, excessPart };
}

/** Applies a processed refund to payment/order books and issues credit notes. Idempotent per refund. */
async function settle(refundId) {
  let creditNoteIds = [];
  let refund;
  await withTxn(async (s) => {
    creditNoteIds = [];
    refund = await Refund.findById(refundId).session(s);
    if (!refund || refund.status === 'processed') return;
    for (const sp of refund.splits) {
      const o = await Order.findById(sp.order).session(s);
      if (!o) continue;
      o.totals.refunded = (o.totals.refunded || 0) + sp.amount;
      o.paymentStatus = o.totals.refunded >= (o.totals.paid || 0) ? PAYMENT_STATUS.REFUNDED : PAYMENT_STATUS.PARTIALLY_REFUNDED;
      await o.save({ session: s });
    }
    // One credit note per invoice touched by this refund.
    const byInvoice = new Map();
    for (const sp of refund.splits) {
      const o = await Order.findById(sp.order).select('invoice').session(s).lean();
      if (o?.invoice) byInvoice.set(String(o.invoice), (byInvoice.get(String(o.invoice)) || 0) + sp.amount);
    }
    for (const [invoiceId, amount] of byInvoice) {
      const cn = await createCreditNote(invoiceId, amount, { reason: refund.reason, refundId: refund._id, by: refund.requestedBy }, s);
      if (cn) creditNoteIds.push(cn._id);
    }
    refund.status = 'processed';
    refund.creditNotes = creditNoteIds;
    await refund.save({ session: s });
  });
  return { refund: await Refund.findById(refundId), creditNoteIds };
}

async function announce(refund, ok) {
  const payment = await Payment.findById(refund.payment).lean();
  emitBranch(refund.branch, ok ? 'refund:processed' : 'refund:failed', { eventId: crypto.randomUUID(), refundId: refund._id, paymentId: refund.payment, amount: refund.amount, at: new Date().toISOString() });
  for (const sp of refund.splits) { const o = await Order.findById(sp.order); if (o) broadcast(o, 'order:updated'); }
  await notifyBranch({
    restaurant: refund.restaurant, branch: refund.branch, type: ok ? 'refund_processed' : 'refund_failed', title: ok ? 'Refund processed' : 'Refund failed',
    message: ok ? `${formatMoney(refund.amount)} refunded${payment?.provider === 'manual' ? ' (handed back by staff)' : ' to the customer'}` : `${formatMoney(refund.amount)} refund failed: ${refund.failureReason}`,
    audienceRoles: ['manager', 'owner'], payload: { refundId: refund._id },
  });
}

/**
 * Full or partial refund of a captured payment.
 * Order of operations keeps the money safe even if the process dies half-way:
 *  1. reserve the amount on the payment (atomic, can never exceed what was paid) and store a pending Refund,
 *  2. ask the gateway (online payments) - skipped for cash, which staff hand back,
 *  3. book it against the orders and issue credit notes.
 * A refund stuck at step 2 stays "pending" and is finished by the gateway's refund webhook.
 */
export async function requestRefund(user, { paymentId, amount, reason, orderId }, idempotencyKey) {
  const key = idempotencyKey ? `refund:${user.restaurant}:${idempotencyKey}` : undefined;
  if (key) { const prior = await Refund.findOne({ idempotencyKey: key }); if (prior) return { refund: prior, replay: true }; }

  const payment = await Payment.findOne({ _id: paymentId, ...tenantFilter(user) });
  if (!payment || !canAccessBranch(user, payment.branch)) throw ApiError.notFound('Payment not found');
  if (!REFUNDABLE.includes(payment.status)) throw ApiError.conflict('Only a received payment can be refunded');
  let amt = amount;
  if (amt == null) {
    const al = orderId && payment.allocations.find((a) => String(a.order) === String(orderId));
    if (orderId && !al) throw ApiError.badRequest('That order was not part of this payment');
    amt = al ? (al.applied || 0) - (al.refunded || 0) : payment.amount - payment.refundedAmount; // a whole order, or everything left
  }
  if (!Number.isInteger(amt) || amt < 1) throw ApiError.badRequest('Enter a valid refund amount');
  // 1. reserve - inside a transaction so two simultaneous refunds can never take the same money twice
  let splits; let excessPart;
  await withTxn(async (sx) => {
    const p = await Payment.findById(payment._id).session(sx);
    if (!p || !REFUNDABLE.includes(p.status)) throw ApiError.conflict('This payment was just refunded. Please refresh.');
    ({ splits, excessPart } = plan(p, amt, orderId));
    p.refundedAmount += amt;
    p.excessRefunded = (p.excessRefunded || 0) + excessPart;
    for (const sp of splits) { const al = p.allocations.find((x) => String(x.order) === String(sp.order)); al.refunded = (al.refunded || 0) + sp.amount; }
    p.status = p.refundedAmount >= p.amount ? 'refunded' : 'partially_refunded';
    await p.save({ session: sx });
  });

  let refund;
  try {
    refund = await Refund.create({
      restaurant: payment.restaurant, branch: payment.branch, payment: payment._id, order: splits[0]?.order, splits, excessPart, amount: amt, reason, status: 'pending',
      provider: payment.provider, requestedBy: user._id, register: (await openRegisterFor(user, payment.branch))?._id, idempotencyKey: key,
    });
  } catch (err) {
    await releaseReservation(payment._id, splits, amt, excessPart);
    if (err.code === 11000 && key) return { refund: await Refund.findOne({ idempotencyKey: key }), replay: true };
    throw err;
  }

  // 2. gateway
  if (payment.provider !== 'manual') {
    try {
      const g = await gateway.refundPayment(payment.providerPaymentId, { amount: amt, receipt: `rf_${refund._id}`, notes: { reason: String(reason || '').slice(0, 200) } });
      refund.providerRefundId = g.id;
      await refund.save();
      if (g.status !== 'processed') return { refund, replay: false, pending: true }; // finished by the webhook
    } catch (err) {
      await releaseReservation(payment._id, splits, amt, excessPart);
      refund.status = 'failed';
      refund.failureReason = err.message;
      await refund.save();
      await announce(refund, false);
      throw err;
    }
  }

  // 3. books
  const { refund: done, creditNoteIds } = await settle(refund._id);
  await announce(done, true);
  return { refund: done, replay: false, creditNoteIds };
}

async function releaseReservation(paymentId, splits, amt, excessPart) {
  await withTxn(async (sx) => {
    const p = await Payment.findById(paymentId).session(sx);
    p.refundedAmount = Math.max(0, p.refundedAmount - amt);
    p.excessRefunded = Math.max(0, (p.excessRefunded || 0) - excessPart);
    for (const sp of splits) { const al = p.allocations.find((x) => String(x.order) === String(sp.order)); if (al) al.refunded = Math.max(0, (al.refunded || 0) - sp.amount); }
    p.status = p.refundedAmount <= 0 ? 'captured' : 'partially_refunded';
    await p.save({ session: sx });
  });
}

/** Gateway refund webhooks: refund.processed finishes a pending refund, refund.failed gives the reservation back. */
export async function handleRefundEvent(body) {
  const type = body?.event;
  const r = body?.payload?.refund?.entity;
  if (!r || !['refund.processed', 'refund.failed'].includes(type)) return null;
  const refund = await Refund.findOne({ providerRefundId: r.id });
  if (!refund) return 'ignored';
  if (refund.status !== 'pending') return 'duplicate';
  if (type === 'refund.processed') {
    const { refund: done } = await settle(refund._id);
    await announce(done, true);
    return 'processed';
  }
  const claimed = await Refund.findOneAndUpdate({ _id: refund._id, status: 'pending' }, { status: 'failed', failureReason: 'The gateway could not process this refund' }, { returnDocument: 'after' });
  if (!claimed) return 'duplicate';
  await releaseReservation(refund.payment, refund.splits, refund.amount, refund.excessPart || 0);
  await announce(claimed, false);
  return 'failed';
}

export async function listRefunds(user, q) {
  const branch = await resolveBranch(user, q.branch);
  const { page, limit, skip } = parsePagination(q, { defaultLimit: 30 });
  const filter = { branch: branch._id, ...(q.status && { status: q.status }) };
  const [items, total] = await Promise.all([
    Refund.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).populate('requestedBy', 'name').populate('order', 'orderNo').populate('creditNotes', 'invoiceNo').lean(),
    Refund.countDocuments(filter),
  ]);
  return { items, meta: pageMeta(total, page, limit) };
}
