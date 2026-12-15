import { Expense, Settings } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { escapeRegex } from '../utils/escapeRegex.js';
import { tenantFilter, canAccessBranch } from '../utils/scope.js';
import { parsePagination, pageMeta } from '../utils/pagination.js';
import { resolveBranch } from './scope.service.js';
import { zonedDayStart } from './payment.service.js';
import { expenseTotals, resolveScope } from './analytics.service.js';

const view = (e) => ({
  _id: e._id, branch: e.branch, category: e.category, title: e.title, vendor: e.vendor, note: e.note, amount: e.amount, date: e.date,
  paymentMethod: e.paymentMethod, source: e.source, editable: e.source === 'manual' && !e.voidedAt,
  voidedAt: e.voidedAt, voidReason: e.voidReason, createdAt: e.createdAt,
  createdBy: e.createdBy && e.createdBy.name ? { _id: e.createdBy._id, name: e.createdBy.name } : e.createdBy,
});

async function today(branch) {
  const tz = (await Settings.findOne({ restaurant: branch.restaurant }).lean())?.timezone || 'Asia/Kolkata';
  return { tz, day: new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date()) };
}

export async function listExpenses(user, q) {
  const sc = await resolveScope(user, q);
  const { page, limit, skip } = parsePagination(q, { defaultLimit: 20 });
  const filter = { branch: { $in: sc.ids }, date: { $gte: sc.from, $lt: sc.to } };
  if (q.category) filter.category = q.category;
  if (q.source) filter.source = q.source;
  if (q.search) { const re = new RegExp(escapeRegex(q.search), 'i'); filter.$or = [{ title: re }, { vendor: re }, { note: re }]; }
  const active = { ...filter, voidedAt: null };
  if (!q.includeVoided) Object.assign(filter, { voidedAt: null });
  const [items, total, summary] = await Promise.all([
    Expense.find(filter).sort({ date: -1, createdAt: -1 }).skip(skip).limit(limit).populate('createdBy', 'name').lean(),
    Expense.countDocuments(filter),
    Expense.aggregate([{ $match: active }, { $group: { _id: '$category', amount: { $sum: '$amount' }, count: { $sum: 1 } } }, { $sort: { amount: -1 } }]),
  ]);
  return {
    items: items.map(view), meta: pageMeta(total, page, limit),
    summary: { total: summary.reduce((a, r) => a + r.amount, 0), count: summary.reduce((a, r) => a + r.count, 0), byCategory: summary.map((r) => ({ category: r._id, amount: r.amount, count: r.count })) },
    range: { from: sc.fromDay, to: sc.toDay }, branches: sc.branches,
  };
}

export async function createExpense(user, body) {
  const branch = await resolveBranch(user, body.branch);
  const t = await today(branch);
  const day = body.date || t.day;
  if (day > t.day) throw ApiError.badRequest('An expense cannot be dated in the future');
  const e = await Expense.create({
    restaurant: branch.restaurant, branch: branch._id, category: body.category, title: body.title, vendor: body.vendor, note: body.note,
    amount: body.amount, date: zonedDayStart(day, t.tz), paymentMethod: body.paymentMethod, source: 'manual', createdBy: user._id,
  });
  return view(e);
}

async function load(user, id) {
  const e = await Expense.findOne({ _id: id, ...tenantFilter(user) });
  if (!e || !canAccessBranch(user, e.branch)) throw ApiError.notFound('Expense not found');
  return e;
}

export async function updateExpense(user, id, body) {
  const e = await load(user, id);
  if (e.voidedAt) throw ApiError.conflict('This expense was cancelled');
  if (e.source !== 'manual') throw ApiError.conflict('This expense was booked automatically (salary or purchase). Correct it where it came from.');
  const set = {};
  for (const k of ['category', 'title', 'vendor', 'note', 'amount', 'paymentMethod']) if (body[k] !== undefined) set[k] = body[k];
  if (body.date) {
    const t = await today({ restaurant: e.restaurant });
    if (body.date > t.day) throw ApiError.badRequest('An expense cannot be dated in the future');
    set.date = zonedDayStart(body.date, t.tz);
  }
  Object.assign(e, set);
  await e.save();
  return view(e);
}

export async function voidExpense(user, id, reason) {
  const e = await load(user, id);
  if (e.source !== 'manual') throw ApiError.conflict('This expense was booked automatically (salary or purchase). Correct it where it came from.');
  const r = await Expense.updateOne({ _id: e._id, voidedAt: null }, { voidedAt: new Date(), voidedBy: user._id, voidReason: reason });
  if (!r.modifiedCount) throw ApiError.conflict('This expense was already cancelled');
  return view(await Expense.findById(e._id));
}

export { expenseTotals };
