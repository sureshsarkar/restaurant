import { PERMISSIONS as P, ROLES } from '@rms/shared';
import { CashRegister, Payment, Refund, Settings } from '../models/index.js';
import { openRegisterFor } from './registerStamp.service.js';
import { ApiError } from '../utils/ApiError.js';
import { tenantFilter } from '../utils/scope.js';
import { parsePagination, pageMeta } from '../utils/pagination.js';
import { resolveBranch } from './scope.service.js';
import { zonedDayStart } from './payment.service.js';

const SEES_ALL = [ROLES.OWNER, ROLES.MANAGER, ROLES.SUPER_ADMIN];
const sum = (a) => a.reduce((x, y) => x + y, 0);

// ---------------------------------------------------------------------------------------------
// Calculation: everything is derived from stamped payments / refunds / movements
// ---------------------------------------------------------------------------------------------
export async function computeSummary(reg) {
  const [payments, refunds] = await Promise.all([
    Payment.find({ register: reg._id, status: { $in: ['captured', 'partially_refunded', 'refunded'] } }).select('method amount').lean(),
    Refund.find({ register: reg._id, status: 'processed' }).populate('payment', 'method').select('amount payment').lean(),
  ]);
  const by = new Map();
  for (const p of payments) {
    const row = by.get(p.method) || by.set(p.method, { method: p.method, count: 0, amount: 0, refunded: 0 }).get(p.method);
    row.count += 1; row.amount += p.amount;
  }
  for (const r of refunds) {
    const m = r.payment?.method || 'other';
    const row = by.get(m) || by.set(m, { method: m, count: 0, amount: 0, refunded: 0 }).get(m);
    row.refunded += r.amount;
  }
  const cashSales = by.get('cash')?.amount || 0;
  const cashRefunds = refunds.filter((r) => r.payment?.method === 'cash').reduce((a, r) => a + r.amount, 0);
  const payIn = sum(reg.movements.filter((m) => m.type === 'pay_in').map((m) => m.amount));
  const payOut = sum(reg.movements.filter((m) => m.type === 'pay_out').map((m) => m.amount));
  const expectedCash = reg.openingCash + cashSales - cashRefunds + payIn - payOut;
  const grossSales = sum(payments.map((p) => p.amount));
  return {
    cashSales, cashRefunds, payIn, payOut, expectedCash, grossSales, refunded: sum(refunds.map((r) => r.amount)), payments: payments.length,
    byMethod: [...by.values()].sort((a, b) => b.amount - a.amount),
  };
}

const view = async (reg) => {
  const r = reg.toObject ? reg.toObject() : reg;
  const summary = r.status === 'closed' && r.summary?.expectedCash !== undefined ? r.summary : await computeSummary(reg);
  return { ...r, summary };
};

// ---------------------------------------------------------------------------------------------
// Open / movements / close
// ---------------------------------------------------------------------------------------------
export async function openRegister(user, { branch, openingCash }) {
  const b = await resolveBranch(user, branch);
  try {
    const reg = await CashRegister.create({ restaurant: b.restaurant, branch: b._id, cashier: user._id, cashierName: user.name, openingCash });
    return view(reg);
  } catch (err) {
    if (err.code === 11000) throw ApiError.conflict('You already have a register open at this branch');
    throw err;
  }
}

export async function currentRegister(user, { branch }) {
  const b = await resolveBranch(user, branch);
  const reg = await openRegisterFor(user, b._id);
  return reg ? view(reg) : null;
}

export async function addMovement(user, { branch, type, amount, reason }) {
  const b = await resolveBranch(user, branch);
  const reg = await openRegisterFor(user, b._id);
  if (!reg) throw ApiError.conflict('Open your register first');
  if (type === 'pay_out') {
    const s = await computeSummary(reg);
    if (amount > s.expectedCash) throw ApiError.badRequest('There is not that much cash in the drawer');
  }
  reg.movements.push({ type, amount, reason, by: user._id });
  await reg.save();
  return view(reg);
}

/** Counting the drawer ends the shift. A difference between counted and expected cash needs an explanation. */
export async function closeRegister(user, { branch, countedCash, note }) {
  const b = await resolveBranch(user, branch);
  const reg = await openRegisterFor(user, b._id);
  if (!reg) throw ApiError.conflict('You have no open register');
  const s = await computeSummary(reg);
  const variance = countedCash - s.expectedCash;
  if (variance !== 0 && !note?.trim()) throw ApiError.badRequest('The count does not match. Please explain the difference.');
  const updated = await CashRegister.findOneAndUpdate({ _id: reg._id, status: 'open' }, {
    status: 'closed', closedAt: new Date(), closedBy: user._id, countedCash, note: note?.trim(),
    summary: { ...s, variance },
  }, { new: true });
  if (!updated) throw ApiError.conflict('This register was already closed');
  return view(updated);
}

// ---------------------------------------------------------------------------------------------
// Reports
// ---------------------------------------------------------------------------------------------
export async function listRegisters(user, q) {
  const b = await resolveBranch(user, q.branch);
  const { page, limit, skip } = parsePagination(q, { defaultLimit: 20 });
  const filter = { branch: b._id };
  if (!SEES_ALL.includes(user.role)) filter.cashier = user._id; // cashiers see their own shifts only
  else if (q.cashier) filter.cashier = q.cashier;
  if (q.status) filter.status = q.status;
  if (q.from || q.to) filter.openedAt = { ...(q.from && { $gte: new Date(q.from) }), ...(q.to && { $lt: new Date(q.to) }) };
  const [items, total] = await Promise.all([CashRegister.find(filter).sort({ openedAt: -1 }).skip(skip).limit(limit), CashRegister.countDocuments(filter)]);
  return { items: await Promise.all(items.map(view)), meta: pageMeta(total, page, limit) };
}

export async function getRegister(user, id) {
  const reg = await CashRegister.findOne({ _id: id, ...tenantFilter(user) });
  if (!reg || (!SEES_ALL.includes(user.role) && String(reg.cashier) !== String(user._id))) throw ApiError.notFound('Register not found');
  const payments = await Payment.find({ register: reg._id }).sort({ createdAt: 1 }).populate('allocations.order', 'orderNo').select('amount method status reference createdAt allocations').lean();
  const refunds = await Refund.find({ register: reg._id }).sort({ createdAt: 1 }).populate('payment', 'method').select('amount reason status createdAt payment').lean();
  return { ...(await view(reg)), paymentList: payments.map((p) => ({ _id: p._id, at: p.createdAt, method: p.method, amount: p.amount, status: p.status, reference: p.reference, orders: p.allocations.map((a) => a.order?.orderNo).filter(Boolean) })), refundList: refunds.map((r) => ({ _id: r._id, at: r.createdAt, amount: r.amount, reason: r.reason, status: r.status, method: r.payment?.method })) };
}

/** End-of-day: every till of the day side by side, plus cash that was taken or returned with no till open. */
export async function dailyReconciliation(user, { branch, date }) {
  if (!user.permissions.includes(P.REGISTER_MANAGE) || !SEES_ALL.includes(user.role)) throw ApiError.forbidden('Only a manager or owner can see the daily reconciliation');
  const b = await resolveBranch(user, branch);
  const settings = await Settings.findOne({ restaurant: b.restaurant }).select('timezone').lean();
  const tz = settings?.timezone || 'Asia/Kolkata';
  const day = date || new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
  const from = zonedDayStart(day, tz);
  const to = new Date(from.getTime() + 24 * 3600_000);

  const registers = await CashRegister.find({ branch: b._id, openedAt: { $gte: from, $lt: to } }).sort({ openedAt: 1 });
  const rows = await Promise.all(registers.map(view));
  const open = rows.filter((r) => r.status === 'open').length;

  const unlinkedPay = await Payment.find({ branch: b._id, method: 'cash', status: { $in: ['captured', 'partially_refunded', 'refunded'] }, register: null, createdAt: { $gte: from, $lt: to } }).select('amount').lean();
  const unlinkedRefunds = await Refund.find({ branch: b._id, status: 'processed', register: null, createdAt: { $gte: from, $lt: to } }).populate('payment', 'method').select('amount payment').lean();
  const unlinkedCashIn = sum(unlinkedPay.map((p) => p.amount));
  const unlinkedCashOut = sum(unlinkedRefunds.filter((r) => r.payment?.method === 'cash').map((r) => r.amount));

  const t = (k) => sum(rows.map((r) => r.summary?.[k] || 0));
  return {
    date: day, timezone: tz, registers: rows, open,
    totals: {
      opening: sum(rows.map((r) => r.openingCash)), cashSales: t('cashSales'), cashRefunds: t('cashRefunds'), payIn: t('payIn'), payOut: t('payOut'), expectedCash: t('expectedCash'),
      counted: sum(rows.filter((r) => r.status === 'closed').map((r) => r.countedCash || 0)), variance: sum(rows.filter((r) => r.status === 'closed').map((r) => r.summary?.variance || 0)),
      grossSales: t('grossSales'), refunded: t('refunded'),
    },
    unlinkedCash: { received: unlinkedCashIn, returned: unlinkedCashOut, count: unlinkedPay.length + unlinkedRefunds.length },
  };
}
