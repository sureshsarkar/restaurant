import { EXPENSE_CATEGORY_LABELS } from '@rms/shared';
import { Expense, Invoice, Restaurant } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import * as A from './analytics.service.js';

/**
 * Downloadable reports. Every report is { key, title, subtitle, notes, columns, rows, totals } and can be shown on screen
 * or exported by export.service.js as CSV / Excel / PDF. Money is integer paise.
 */

const col = (key, label, type = 'text') => ({ key, label, type });
const label = (s) => s.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());

async function header(sc, title) {
  const r = await Restaurant.findById(sc.restaurant).select('name').lean();
  const where = sc.multi ? `All branches (${sc.branches.length})` : sc.branches[0].name;
  return { restaurantName: r?.name || '', title, subtitle: `${where} · ${sc.fromDay} to ${sc.toDay} · time zone ${sc.tz}` };
}

const DEFS = {
  'sales-daily': { title: 'Sales summary', blurb: 'Orders, billed amounts, tax, tips and refunds by day, week, month or year.', async build(sc, q) {
    const g = A.normGran(q.granularity, sc.span);
    const rows = await A.salesSeriesFor(sc, g);
    const t = await A.salesTotals(sc);
    return {
      notes: ['Orders count once they reached the kitchen and were not cancelled. Net sales = billed - refunds. Net revenue = net sales without GST and tips.'],
      columns: [col('key', g === 'day' ? 'Date' : g === 'week' ? 'Week starting' : g === 'month' ? 'Month' : 'Year', 'date'), col('orders', 'Orders', 'int'), col('gross', 'Billed', 'money'), col('discount', 'Discounts', 'money'), col('tax', 'GST', 'money'), col('tip', 'Tips', 'money'), col('refunds', 'Refunds', 'money'), col('netSales', 'Net sales', 'money'), col('netRevenue', 'Net revenue', 'money'), col('aov', 'Avg order', 'money')],
      rows, totals: { key: 'Total', ...t },
    };
  } },
  'item-sales': { title: 'Item sales', blurb: 'Quantity and sales for every dish.', async build(sc) {
    const rows = await A.itemRows(sc, 2000);
    const total = rows.reduce((a, r) => a + r.sales, 0);
    return {
      notes: ['Sales are the item lines before order-level discounts, GST and tips.'],
      columns: [col('name', 'Item'), col('quantity', 'Quantity', 'int'), col('sales', 'Sales', 'money'), col('share', 'Share of sales', 'pct')],
      rows: rows.map((r) => ({ ...r, share: total ? (r.sales / total) * 100 : 0 })), totals: { name: 'Total', quantity: rows.reduce((a, r) => a + r.quantity, 0), sales: total, share: total ? 100 : 0 },
    };
  } },
  'category-sales': { title: 'Category sales', blurb: 'Sales by menu category.', async build(sc) {
    const rows = await A.categoryRows(sc);
    const total = rows.reduce((a, r) => a + r.sales, 0);
    return {
      notes: ['Sales are the item lines before order-level discounts, GST and tips.'],
      columns: [col('category', 'Category'), col('items', 'Dishes sold', 'int'), col('quantity', 'Quantity', 'int'), col('sales', 'Sales', 'money'), col('share', 'Share of sales', 'pct')],
      rows: rows.map((r) => ({ ...r, share: total ? (r.sales / total) * 100 : 0 })), totals: { category: 'Total', items: rows.reduce((a, r) => a + r.items, 0), quantity: rows.reduce((a, r) => a + r.quantity, 0), sales: total, share: total ? 100 : 0 },
    };
  } },
  payments: { title: 'Payments by method', blurb: 'Money received and refunded, by payment method.', async build(sc) {
    const rows = (await A.paymentRows(sc)).map((r) => ({ ...r, method: label(r.method) }));
    const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
    return {
      notes: ['Counted on the day the payment was received, so it can differ from sales (guests who pay later). For open payment problems see Payments & refunds → Reconciliation.'],
      columns: [col('method', 'Method'), col('count', 'Payments', 'int'), col('amount', 'Received', 'money'), col('refunded', 'Refunded', 'money'), col('net', 'Net', 'money')],
      rows, totals: { method: 'Total', count: sum('count'), amount: sum('amount'), refunded: sum('refunded'), net: sum('net') },
    };
  } },
  expenses: { title: 'Expenses', blurb: 'Every expense in the period (voided ones are left out).', async build(sc) {
    const list = await Expense.find({ branch: { $in: sc.ids }, date: { $gte: sc.from, $lt: sc.to }, voidedAt: null }).sort({ date: 1, createdAt: 1 }).limit(5000).lean();
    const names = new Map(sc.branches.map((b) => [String(b._id), b.name]));
    const day = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: sc.tz }).format(d);
    return {
      notes: list.length >= 5000 ? ['Showing the first 5,000 expenses; narrow the dates to see the rest.'] : [],
      columns: [col('date', 'Date', 'date'), ...(sc.multi ? [col('branch', 'Branch')] : []), col('category', 'Category'), col('title', 'Description'), col('vendor', 'Vendor'), col('method', 'Paid by'), col('source', 'Source'), col('amount', 'Amount', 'money')],
      rows: list.map((e) => ({ date: day(e.date), branch: names.get(String(e.branch)), category: EXPENSE_CATEGORY_LABELS[e.category] || label(e.category), title: e.title || '', vendor: e.vendor || '', method: e.paymentMethod ? label(e.paymentMethod) : '', source: e.source === 'manual' ? 'Entered' : e.source === 'salary' ? 'Salary payment' : 'Purchase order', amount: e.amount })),
      totals: { date: 'Total', amount: list.reduce((a, e) => a + e.amount, 0) },
    };
  } },
  tax: { title: 'Tax (GST) report', blurb: 'GST collected on invoices less credit notes, by tax component and rate.', async build(sc) {
    const rows = await Invoice.aggregate([
      { $match: { branch: { $in: sc.ids }, createdAt: { $gte: sc.from, $lt: sc.to } } },
      { $facet: {
        tax: [{ $unwind: '$taxes' }, { $group: { _id: { name: '$taxes.name', rateBp: '$taxes.rateBp' }, collected: { $sum: { $cond: [{ $eq: ['$type', 'invoice'] }, '$taxes.amount', 0] } }, reversed: { $sum: { $cond: [{ $eq: ['$type', 'credit_note'] }, '$taxes.amount', 0] } } } }],
        docs: [{ $group: { _id: '$type', n: { $sum: 1 }, taxable: { $sum: { $subtract: ['$subtotal', '$discount'] } } } }],
      } },
    ]);
    const tax = (rows[0]?.tax || []).sort((a, b) => a._id.rateBp - b._id.rateBp || a._id.name.localeCompare(b._id.name));
    const docs = Object.fromEntries((rows[0]?.docs || []).map((d) => [d._id, d]));
    const taxable = (docs.invoice?.taxable || 0) - (docs.credit_note?.taxable || 0);
    const out = tax.map((t) => ({ name: t._id.name, rate: t._id.rateBp / 100, collected: t.collected, reversed: t.reversed, net: t.collected - t.reversed }));
    return {
      notes: [`Based on ${docs.invoice?.n || 0} invoices and ${docs.credit_note?.n || 0} credit notes issued in the period (by issue date).`, `Net taxable value, all rates (items less discounts, after credit notes): Rs. ${(taxable / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}. Invoices do not store a taxable value per rate.`],
      columns: [col('name', 'Tax'), col('rate', 'Rate', 'pct'), col('collected', 'Collected', 'money'), col('reversed', 'Credit notes', 'money'), col('net', 'Net tax', 'money')],
      rows: out, totals: { name: 'Total', collected: out.reduce((a, r) => a + r.collected, 0), reversed: out.reduce((a, r) => a + r.reversed, 0), net: out.reduce((a, r) => a + r.net, 0) },
    };
  } },
  'profit-loss': { title: 'Profit & loss (estimate)', blurb: 'Net revenue less expenses for the period.', async build(sc) {
    const [s, e] = await Promise.all([A.salesTotals(sc), A.expenseTotals(sc)]);
    const pct = (v) => (s.netRevenue ? (v / s.netRevenue) * 100 : null);
    const rows = [
      { line: 'Billed to customers (gross sales)', amount: s.gross },
      { line: 'Less: refunds', amount: -s.refunds },
      { line: 'Net sales', amount: s.netSales },
      { line: 'Less: GST collected', amount: -s.tax },
      { line: 'Less: tips', amount: -s.tip },
      { line: 'Net revenue', amount: s.netRevenue, share: 100 },
      ...e.byCategory.map((c) => ({ line: `Expense: ${EXPENSE_CATEGORY_LABELS[c.category] || label(c.category)}`, amount: -c.amount, share: pct(c.amount) })),
      { line: 'Total expenses', amount: -e.total, share: pct(e.total) },
    ];
    return {
      notes: ['An estimate on a cash basis: purchases and salaries count in the month they were booked, not when the stock was used. It does not include depreciation, loan interest or income tax.'],
      columns: [col('line', 'Line'), col('amount', 'Amount', 'money'), col('share', '% of net revenue', 'pct')],
      rows, totals: { line: 'Estimated profit', amount: s.netRevenue - e.total, share: pct(s.netRevenue - e.total) },
    };
  } },
  'branch-summary': { title: 'Branch comparison', blurb: 'Sales, expenses and profit side by side for every branch.', async build(sc, q, user) {
    const r = await A.branchComparison(user, { ...q, branch: undefined });
    return {
      notes: ['Net revenue = net sales without GST and tips. Profit = net revenue - expenses.'],
      columns: [col('name', 'Branch'), col('orders', 'Orders', 'int'), col('netSales', 'Net sales', 'money'), col('netRevenue', 'Net revenue', 'money'), col('expenses', 'Expenses', 'money'), col('profit', 'Profit', 'money'), col('aov', 'Avg order', 'money'), col('customers', 'Customers', 'int')],
      rows: r.rows.map((x) => ({ name: x.branch.name, ...x })), totals: { name: 'All branches', ...r.totals },
    };
  } },
};

export const REPORT_LIST = Object.entries(DEFS).map(([key, d]) => ({ key, title: d.title, blurb: d.blurb }));

export async function buildReport(user, key, q) {
  const def = DEFS[key];
  if (!def) throw ApiError.notFound('Unknown report');
  const sc = await A.resolveScope(user, q);
  const body = await def.build(sc, q, user);
  return { key, ...(await header(sc, def.title)), range: { from: sc.fromDay, to: sc.toDay }, ...body };
}
