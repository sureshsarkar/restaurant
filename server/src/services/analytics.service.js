import mongoose from 'mongoose';
import { ORDER_STATUS, ROLES, TABLE_STATUS } from '@rms/shared';
import { Branch, Customer, Expense, Inventory, MenuItem, Category, Order, OrderItem, Payment, Settings, Table, TableSession } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { resolveBranch } from './scope.service.js';
import { zonedDayStart } from './payment.service.js';

/**
 * Business analytics. Definitions used everywhere (and printed on the reports):
 *  - An order counts once it has reached the kitchen (paid, or approved to pay later) and was not cancelled.
 *  - Gross sales = what customers were billed (items - discounts + tax + tip). Net sales = gross sales - refunds.
 *  - Net revenue = net sales without the GST collected and without tips (those are not the restaurant's income).
 *  - Estimated profit = net revenue - expenses booked in the period (cash basis: purchases and salaries count when booked).
 *  - Everything is grouped by the restaurant's time zone, never by UTC.
 */

const oid = (x) => new mongoose.Types.ObjectId(String(x));
const MAX_DAYS = 1830;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export const addDays = (day, n) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10); };
const daysBetween = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400_000);
const mondayOf = (day) => { const wd = new Date(`${day}T00:00:00Z`).getUTCDay(); return addDays(day, -((wd + 6) % 7)); };

/** Which branches, which days, which time zone. `branch` = one id, or empty / "all" for every branch the user may see. */
export async function resolveScope(user, q = {}) {
  let branches;
  if (q.branch && q.branch !== 'all') {
    branches = [await resolveBranch(user, q.branch)];
  } else if (user.role === ROLES.SUPER_ADMIN) {
    // A platform admin belongs to no restaurant, so "all branches" means all branches of one restaurant
    // (the oldest). Naming a branch id switches to any other restaurant. Never mixes restaurants (tax/time zone differ).
    const first = await Branch.findOne({}).sort({ createdAt: 1 }).lean();
    branches = first ? await Branch.find({ restaurant: first.restaurant }).sort({ name: 1 }) : [];
  } else if (user.role === ROLES.OWNER) {
    branches = await Branch.find({ restaurant: user.restaurant }).sort({ name: 1 });
  } else {
    branches = await Branch.find({ restaurant: user.restaurant, _id: { $in: user.branches || [] } }).sort({ name: 1 });
  }
  if (!branches.length) throw ApiError.forbidden('You do not have access to any branch');
  const restaurant = branches[0].restaurant;
  const settings = await Settings.findOne({ restaurant }).lean();
  const tz = settings?.timezone || 'Asia/Kolkata';
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
  const toDay = q.to || today;
  const fromDay = q.from || addDays(toDay, -29);
  if (!DAY_RE.test(fromDay) || !DAY_RE.test(toDay)) throw ApiError.badRequest('Dates must look like 2026-12-31');
  if (fromDay > toDay) throw ApiError.badRequest('The start date is after the end date');
  const span = daysBetween(fromDay, toDay) + 1;
  if (span > MAX_DAYS) throw ApiError.badRequest('Choose a period of at most 5 years');
  return {
    user, restaurant, tz, today, fromDay, toDay, span,
    branches: branches.map((b) => ({ _id: b._id, name: b.name, code: b.code })),
    ids: branches.map((b) => oid(b._id)),
    multi: branches.length > 1,
    from: zonedDayStart(fromDay, tz), to: zonedDayStart(addDays(toDay, 1), tz),
    restaurantName: undefined,
  };
}

const shiftScope = (sc, n) => { // the equally long period right before (for "vs previous period")
  const fromDay = addDays(sc.fromDay, -n); const toDay = addDays(sc.fromDay, -1);
  return { ...sc, fromDay, toDay, from: zonedDayStart(fromDay, sc.tz), to: zonedDayStart(addDays(toDay, 1), sc.tz) };
};

const baseMatch = (sc) => ({ branch: { $in: sc.ids }, createdAt: { $gte: sc.from, $lt: sc.to }, releasedToKitchenAt: { $ne: null } });
const liveMatch = (sc) => ({ ...baseMatch(sc), status: { $ne: ORDER_STATUS.CANCELLED } });

// Per order: what is left of tax and tip after refunds (a refund is spread evenly over the bill).
const netFacts = { $addFields: {
  keep: { $cond: [{ $gt: ['$totals.grandTotal', 0] }, { $max: [0, { $divide: [{ $subtract: ['$totals.grandTotal', '$totals.refunded'] }, '$totals.grandTotal'] }] }, 1] },
} };
const netFacts2 = { $addFields: {
  netTax: { $round: [{ $multiply: ['$totals.taxTotal', '$keep'] }, 0] },
  netTip: { $round: [{ $multiply: ['$totals.tip', '$keep'] }, 0] },
} };
const salesGroup = (id) => ({ $group: {
  _id: id, orders: { $sum: 1 }, gross: { $sum: '$totals.grandTotal' }, refunds: { $sum: '$totals.refunded' }, discount: { $sum: '$totals.discount' },
  tax: { $sum: '$netTax' }, tip: { $sum: '$netTip' }, taxGross: { $sum: '$totals.taxTotal' }, tipGross: { $sum: '$totals.tip' },
} });
const finishSales = (g) => {
  const gross = g?.gross || 0; const refunds = g?.refunds || 0; const orders = g?.orders || 0;
  const netSales = gross - refunds; const tax = g?.tax || 0; const tip = g?.tip || 0;
  return { orders, gross, refunds, discount: g?.discount || 0, netSales, tax, tip, netRevenue: netSales - tax - tip, aov: orders ? Math.round(netSales / orders) : 0 };
};

export async function salesTotals(sc) {
  const [g] = await Order.aggregate([{ $match: liveMatch(sc) }, netFacts, netFacts2, salesGroup(null)]);
  return finishSales(g);
}

async function expenseTotals(sc) {
  const rows = await Expense.aggregate([
    { $match: { branch: { $in: sc.ids }, date: { $gte: sc.from, $lt: sc.to }, voidedAt: null } },
    { $group: { _id: '$category', amount: { $sum: '$amount' }, count: { $sum: 1 } } }, { $sort: { amount: -1 } },
  ]);
  return { total: rows.reduce((a, r) => a + r.amount, 0), byCategory: rows.map((r) => ({ category: r._id, amount: r.amount, count: r.count })) };
}

// ---------------------------------------------------------------------------------------------
// Overview (the dashboard's number cards)
// ---------------------------------------------------------------------------------------------
export async function overview(user, q) {
  const sc = await resolveScope(user, q);
  const prev = shiftScope(sc, sc.span);
  const cashExpr = { $switch: { branches: [{ case: { $eq: ['$method', 'cash'] }, then: 'cash' }, { case: { $in: ['$provider', ['razorpay', 'mock']] }, then: 'online' }], default: 'counter' } };
  const [statusRows, sales, prevSales, expenses, payRows, customersServed, newCustomers, totalCustomers, tableRows, stockRows, topItems] = await Promise.all([
    Order.aggregate([{ $match: baseMatch(sc) }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    salesTotals(sc),
    salesTotals(prev),
    expenseTotals(sc),
    Payment.aggregate([{ $match: { branch: { $in: sc.ids }, capturedAt: { $gte: sc.from, $lt: sc.to }, status: { $in: ['captured', 'refunded', 'partially_refunded'] } } }, { $group: { _id: cashExpr, amount: { $sum: '$amount' }, refunded: { $sum: '$refundedAmount' }, count: { $sum: 1 } } }]),
    Order.aggregate([{ $match: { ...liveMatch(sc), customer: { $ne: null } } }, { $group: { _id: '$customer' } }, { $count: 'n' }]),
    Customer.countDocuments({ restaurant: sc.restaurant, createdAt: { $gte: sc.from, $lt: sc.to } }),
    Customer.countDocuments({ restaurant: sc.restaurant, anonymisedAt: null }),
    Table.aggregate([{ $match: { branch: { $in: sc.ids }, isActive: true } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    Inventory.aggregate([{ $match: { branch: { $in: sc.ids } } }, { $group: { _id: null, out: { $sum: { $cond: [{ $lte: ['$quantity', 0] }, 1, 0] } }, low: { $sum: { $cond: [{ $and: [{ $gt: ['$quantity', 0] }, { $gt: ['$reorderLevel', 0] }, { $lte: ['$quantity', '$reorderLevel'] }] }, 1, 0] } } } }]),
    itemRows(sc, 5),
  ]);
  const status = Object.fromEntries(statusRows.map((r) => [r._id, r.n]));
  const n = (...s) => s.reduce((a, k) => a + (status[k] || 0), 0);
  const pay = Object.fromEntries(payRows.map((r) => [r._id, r]));
  const tables = Object.fromEntries(tableRows.map((r) => [r._id, r.n]));
  const tableTotal = tableRows.reduce((a, r) => a + r.n, 0);
  return {
    range: { from: sc.fromDay, to: sc.toDay, days: sc.span, timezone: sc.tz },
    branches: sc.branches,
    sales,
    previous: { netSales: prevSales.netSales, netRevenue: prevSales.netRevenue, orders: prevSales.orders, aov: prevSales.aov },
    orders: {
      total: Object.values(status).reduce((a, b) => a + b, 0),
      completed: n(ORDER_STATUS.SERVED, ORDER_STATUS.COMPLETED),
      pending: n(ORDER_STATUS.PLACED, ORDER_STATUS.CONFIRMED, ORDER_STATUS.PREPARING, ORDER_STATUS.READY),
      cancelled: n(ORDER_STATUS.CANCELLED),
    },
    customers: { served: customersServed[0]?.n || 0, new: newCustomers, total: totalCustomers },
    tables: { total: tableTotal, available: tables[TABLE_STATUS.AVAILABLE] || 0, active: (tables[TABLE_STATUS.OCCUPIED] || 0) + (tables[TABLE_STATUS.PREPARING] || 0) + (tables[TABLE_STATUS.BILL_REQUESTED] || 0), reserved: tables[TABLE_STATUS.RESERVED] || 0, unavailable: tables[TABLE_STATUS.UNAVAILABLE] || 0 },
    payments: {
      online: pay.online?.amount || 0, cash: pay.cash?.amount || 0, counter: pay.counter?.amount || 0,
      refunded: payRows.reduce((a, r) => a + r.refunded, 0), total: payRows.reduce((a, r) => a + r.amount, 0),
    },
    expenses,
    profit: sales.netRevenue - expenses.total,
    lowStock: { low: stockRows[0]?.low || 0, out: stockRows[0]?.out || 0 },
    topItems,
  };
}

// ---------------------------------------------------------------------------------------------
// Time series
// ---------------------------------------------------------------------------------------------
const GRAN = { day: '%Y-%m-%d', month: '%Y-%m', year: '%Y' };
const bucketExpr = (g, field, tz) => (g === 'week'
  ? { $dateToString: { format: '%Y-%m-%d', timezone: tz, date: { $dateTrunc: { date: field, unit: 'week', startOfWeek: 'monday', timezone: tz } } } }
  : { $dateToString: { format: GRAN[g], timezone: tz, date: field } });

function bucketKeys(g, fromDay, toDay) {
  const keys = [];
  if (g === 'day') for (let d = fromDay; d <= toDay; d = addDays(d, 1)) keys.push(d);
  else if (g === 'week') for (let d = mondayOf(fromDay); d <= toDay; d = addDays(d, 7)) keys.push(d);
  else if (g === 'month') { let [y, m] = fromDay.split('-').map(Number); const [ty, tm] = toDay.split('-').map(Number); while (y < ty || (y === ty && m <= tm)) { keys.push(`${y}-${String(m).padStart(2, '0')}`); m += 1; if (m > 12) { m = 1; y += 1; } } }
  else { for (let y = Number(fromDay.slice(0, 4)); y <= Number(toDay.slice(0, 4)); y += 1) keys.push(String(y)); }
  return keys;
}
const normGran = (g, span) => (['day', 'week', 'month', 'year'].includes(g) ? g : span > 400 ? 'month' : span > 92 ? 'week' : 'day');

export async function salesSeriesFor(sc, g) {
  const rows = await Order.aggregate([{ $match: liveMatch(sc) }, netFacts, netFacts2, salesGroup(bucketExpr(g, '$createdAt', sc.tz))]);
  const by = new Map(rows.map((r) => [r._id, finishSales(r)]));
  const empty = finishSales(null);
  return bucketKeys(g, sc.fromDay, sc.toDay).map((key) => ({ key, ...(by.get(key) || empty) }));
}

export async function salesSeries(user, q) {
  const sc = await resolveScope(user, q);
  const g = normGran(q.granularity, sc.span);
  return { granularity: g, range: { from: sc.fromDay, to: sc.toDay }, points: await salesSeriesFor(sc, g) };
}

export async function revenueVsExpenses(user, q) {
  const sc = await resolveScope(user, q);
  const g = normGran(q.granularity, sc.span);
  const [orders, exps] = await Promise.all([
    Order.aggregate([{ $match: liveMatch(sc) }, netFacts, netFacts2, salesGroup(bucketExpr(g, '$createdAt', sc.tz))]),
    Expense.aggregate([{ $match: { branch: { $in: sc.ids }, date: { $gte: sc.from, $lt: sc.to }, voidedAt: null } }, { $group: { _id: bucketExpr(g, '$date', sc.tz), amount: { $sum: '$amount' } } }]),
  ]);
  const o = new Map(orders.map((r) => [r._id, finishSales(r).netRevenue])); const e = new Map(exps.map((r) => [r._id, r.amount]));
  const points = bucketKeys(g, sc.fromDay, sc.toDay).map((key) => { const revenue = o.get(key) || 0; const expenses = e.get(key) || 0; return { key, revenue, expenses, profit: revenue - expenses }; });
  return { granularity: g, range: { from: sc.fromDay, to: sc.toDay }, points, totals: points.reduce((a, p) => ({ revenue: a.revenue + p.revenue, expenses: a.expenses + p.expenses, profit: a.profit + p.profit }), { revenue: 0, expenses: 0, profit: 0 }) };
}

// ---------------------------------------------------------------------------------------------
// Breakdowns
// ---------------------------------------------------------------------------------------------
// Item lines of counted orders. Line totals are before order-level discounts, tax and tip.
async function itemPipeline(sc) {
  return [
    { $match: { branch: { $in: sc.ids }, createdAt: { $gte: sc.from, $lt: sc.to }, status: { $ne: 'cancelled' } } },
    { $lookup: { from: Order.collection.name, localField: 'order', foreignField: '_id', as: 'o', pipeline: [{ $project: { status: 1, releasedToKitchenAt: 1 } }] } },
    // $expr on purpose: `$ne: null` on an array-index path ('o.0.x') silently matches nothing.
    { $match: { $expr: { $and: [{ $ne: [{ $arrayElemAt: ['$o.status', 0] }, ORDER_STATUS.CANCELLED] }, { $eq: [{ $type: { $arrayElemAt: ['$o.releasedToKitchenAt', 0] } }, 'date'] }] } } },
  ];
}

async function itemRows(sc, limit = 10) {
  const rows = await OrderItem.aggregate([
    ...(await itemPipeline(sc)),
    { $group: { _id: '$menuItem', name: { $first: '$name' }, quantity: { $sum: '$quantity' }, sales: { $sum: '$lineTotal' } } },
    { $sort: { sales: -1, quantity: -1 } }, { $limit: limit },
  ]);
  return rows.map((r) => ({ menuItem: r._id, name: r.name, quantity: r.quantity, sales: r.sales }));
}

async function categoryRows(sc) {
  const rows = await OrderItem.aggregate([
    ...(await itemPipeline(sc)),
    { $group: { _id: '$menuItem', quantity: { $sum: '$quantity' }, sales: { $sum: '$lineTotal' } } },
    { $lookup: { from: MenuItem.collection.name, localField: '_id', foreignField: '_id', as: 'mi', pipeline: [{ $project: { category: 1 } }] } },
    { $group: { _id: { $arrayElemAt: ['$mi.category', 0] }, quantity: { $sum: '$quantity' }, sales: { $sum: '$sales' }, items: { $sum: 1 } } },
    { $lookup: { from: Category.collection.name, localField: '_id', foreignField: '_id', as: 'cat', pipeline: [{ $project: { name: 1 } }] } },
    { $sort: { sales: -1 } },
  ]);
  return rows.map((r) => ({ category: r.cat[0]?.name || 'Uncategorised', quantity: r.quantity, sales: r.sales, items: r.items }));
}

async function paymentRows(sc) {
  const rows = await Payment.aggregate([
    { $match: { branch: { $in: sc.ids }, capturedAt: { $gte: sc.from, $lt: sc.to }, status: { $in: ['captured', 'refunded', 'partially_refunded'] } } },
    { $group: { _id: { $ifNull: ['$gatewayMethod', '$method'] }, count: { $sum: 1 }, amount: { $sum: '$amount' }, refunded: { $sum: '$refundedAmount' } } }, { $sort: { amount: -1 } },
  ]);
  return rows.map((r) => ({ method: r._id || 'other', count: r.count, amount: r.amount, refunded: r.refunded, net: r.amount - r.refunded }));
}

async function hourRows(sc) {
  const rows = await Order.aggregate([{ $match: liveMatch(sc) }, { $group: { _id: { $hour: { date: '$createdAt', timezone: sc.tz } }, orders: { $sum: 1 }, gross: { $sum: '$totals.grandTotal' }, refunds: { $sum: '$totals.refunded' } } }]);
  const by = new Map(rows.map((r) => [r._id, r]));
  return Array.from({ length: 24 }, (_, hour) => ({ hour, orders: by.get(hour)?.orders || 0, netSales: (by.get(hour)?.gross || 0) - (by.get(hour)?.refunds || 0) }));
}

async function tableRows(sc) {
  const [orders, sessions] = await Promise.all([
    Order.aggregate([{ $match: { ...liveMatch(sc), table: { $ne: null } } }, { $group: { _id: '$table', orders: { $sum: 1 }, gross: { $sum: '$totals.grandTotal' }, refunds: { $sum: '$totals.refunded' } } }]),
    TableSession.aggregate([{ $match: { branch: { $in: sc.ids }, startedAt: { $gte: sc.from, $lt: sc.to }, status: 'closed', closedAt: { $ne: null } } }, { $group: { _id: '$table', sessions: { $sum: 1 }, avgMs: { $avg: { $subtract: ['$closedAt', '$startedAt'] } } } }]),
  ]);
  const ids = [...new Set([...orders.map((o) => String(o._id)), ...sessions.map((s) => String(s._id))])];
  const tables = await Table.find({ _id: { $in: ids } }).select('number branch').lean();
  const branchName = new Map(sc.branches.map((b) => [String(b._id), b.name]));
  const so = new Map(orders.map((o) => [String(o._id), o])); const ss = new Map(sessions.map((s) => [String(s._id), s]));
  return tables.map((t) => {
    const o = so.get(String(t._id)); const s = ss.get(String(t._id));
    return { table: t._id, number: t.number, branch: branchName.get(String(t.branch)), orders: o?.orders || 0, netSales: (o?.gross || 0) - (o?.refunds || 0), sessions: s?.sessions || 0, avgMinutes: s ? Math.round(s.avgMs / 60000) : 0 };
  }).sort((a, b) => b.netSales - a.netSales || a.number - b.number);
}

export async function breakdown(user, q) {
  const sc = await resolveScope(user, q);
  const limit = Math.min(Math.max(parseInt(q.limit, 10) || 10, 1), 100);
  const kinds = { categories: () => categoryRows(sc), items: () => itemRows(sc, limit), payments: () => paymentRows(sc), hours: () => hourRows(sc), tables: () => tableRows(sc) };
  if (!kinds[q.kind]) throw ApiError.badRequest('Unknown breakdown');
  return { kind: q.kind, range: { from: sc.fromDay, to: sc.toDay }, rows: await kinds[q.kind]() };
}

// ---------------------------------------------------------------------------------------------
// Branch comparison (owner / multi-branch managers)
// ---------------------------------------------------------------------------------------------
export async function branchComparison(user, q) {
  const sc = await resolveScope(user, { ...q, branch: q.branch && q.branch !== 'all' ? q.branch : undefined });
  const [sales, exps, customers] = await Promise.all([
    Order.aggregate([{ $match: liveMatch(sc) }, netFacts, netFacts2, salesGroup('$branch')]),
    Expense.aggregate([{ $match: { branch: { $in: sc.ids }, date: { $gte: sc.from, $lt: sc.to }, voidedAt: null } }, { $group: { _id: '$branch', amount: { $sum: '$amount' } } }]),
    Order.aggregate([{ $match: { ...liveMatch(sc), customer: { $ne: null } } }, { $group: { _id: { branch: '$branch', customer: '$customer' } } }, { $group: { _id: '$_id.branch', n: { $sum: 1 } } }]),
  ]);
  const s = new Map(sales.map((r) => [String(r._id), finishSales(r)])); const e = new Map(exps.map((r) => [String(r._id), r.amount])); const c = new Map(customers.map((r) => [String(r._id), r.n]));
  const rows = sc.branches.map((b) => {
    const t = s.get(String(b._id)) || finishSales(null); const expenses = e.get(String(b._id)) || 0;
    return { branch: b, ...t, expenses, profit: t.netRevenue - expenses, customers: c.get(String(b._id)) || 0 };
  });
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  const totals = { orders: sum('orders'), gross: sum('gross'), refunds: sum('refunds'), netSales: sum('netSales'), netRevenue: sum('netRevenue'), expenses: sum('expenses'), profit: sum('profit'), customers: sum('customers') };
  totals.aov = totals.orders ? Math.round(totals.netSales / totals.orders) : 0;
  return { range: { from: sc.fromDay, to: sc.toDay }, rows, totals };
}

export { bucketKeys, normGran, expenseTotals, paymentRows, categoryRows, itemRows, tableRows, hourRows, bucketExpr, liveMatch, netFacts, netFacts2, salesGroup, finishSales };
