import zlib from 'node:zlib';
import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app, seeded, loginAs, authed } from './helpers.js';
import { seedMenu } from '../src/seed/menu.seed.js';
import { hashPassword } from '../src/services/auth.service.js';
import { zonedDayStart } from '../src/services/payment.service.js';
import { addDays } from '../src/services/analytics.service.js';
import { AuditLog, Branch, Expense, Invoice, MenuItem, Order, OrderItem, Payment, Restaurant, Table, TableSession, User } from '../src/models/index.js';

const TZ = 'Asia/Kolkata';
const todayStr = () => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date());
const day = (n) => addDays(todayStr(), n);
const at = (d, hhmm) => { const [h, m] = hhmm.split(':').map(Number); return new Date(zonedDayStart(d, TZ).getTime() + (h * 60 + m) * 60_000); };

let ctx; let owner; let manager; let chef; let waiter; let cashier; let tables; let seq = 0;
const get = (who, url) => request(app).get(url).set(authed(who.token));
const post = (who, url, body) => request(app).post(url).set(authed(who.token)).send(body);
const patch = (who, url, body) => request(app).patch(url).set(authed(who.token)).send(body);
const branchId = () => String(ctx.branch._id);
const range = (a, b) => `from=${a}&to=${b}`;

// Builds an order exactly as the totals should read; `when` is the local date-time it was placed.
async function mkOrder({ branch = ctx.branch, table, subtotal, tax = 0, tip = 0, refunded = 0, status = 'served', released = true, when, items = [], discount = 0, customer }) {
  const grandTotal = subtotal - discount + tax + tip;
  const o = await Order.create({
    restaurant: ctx.restaurant._id, branch: branch._id, orderNo: `T${++seq}`, type: 'dine_in', table: table?._id, status, customer,
    paymentStatus: 'paid', releasedToKitchenAt: released ? when : null,
    totals: { subtotal, discount, taxTotal: tax, taxes: tax ? [{ name: 'GST', rateBp: 500, amount: tax }] : [], tip, grandTotal, paid: grandTotal, refunded },
  });
  await Order.collection.updateOne({ _id: o._id }, { $set: { createdAt: when } });
  for (const it of items) {
    const mi = await MenuItem.findOne({ name: it.name });
    await OrderItem.create({ restaurant: ctx.restaurant._id, branch: branch._id, order: o._id, menuItem: mi._id, name: it.name, quantity: it.qty, unitPrice: it.total / it.qty, lineTotal: it.total, status: 'served' });
  }
  return o;
}
async function mkPayment({ amount, method = 'cash', provider = 'manual', gatewayMethod, refundedAmount = 0, when, branch = ctx.branch }) {
  return Payment.create({ restaurant: ctx.restaurant._id, branch: branch._id, amount, method, provider, gatewayMethod, refundedAmount, status: refundedAmount ? 'partially_refunded' : 'captured', capturedAt: when });
}
const mkExpense = (o) => Expense.create({ restaurant: ctx.restaurant._id, branch: ctx.branch._id, source: 'manual', ...o });

// A small, hand-checkable month: see the arithmetic in the tests.
async function fixture() {
  const [t1, t2] = tables;
  await mkOrder({ table: t1, subtotal: 10000, tax: 500, when: at(day(-1), '12:30'), items: [{ name: 'Margherita Pizza', qty: 1, total: 10000 }] });
  await mkOrder({ table: t1, subtotal: 20000, tax: 1000, tip: 2000, refunded: 11500, status: 'completed', when: at(day(-1), '12:45'), items: [{ name: 'Margherita Pizza', qty: 1, total: 10000 }, { name: 'Cold Coffee', qty: 2, total: 10000 }] });
  await mkOrder({ table: t2, subtotal: 5000, tax: 250, status: 'preparing', when: at(day(0), '19:10'), items: [{ name: 'Cold Coffee', qty: 1, total: 5000 }] });
  await mkOrder({ table: t2, subtotal: 9999, status: 'cancelled', when: at(day(-1), '13:00'), items: [{ name: 'Margherita Pizza', qty: 1, total: 9999 }] });
  await mkOrder({ table: t2, subtotal: 7777, status: 'placed', released: false, when: at(day(-1), '14:00') }); // prepaid order that was never paid
  await mkOrder({ table: t1, subtotal: 88888, when: at(day(-40), '12:00') }); // far outside the period
}

beforeEach(async () => {
  ctx = await seeded();
  await seedMenu(ctx.restaurant, ctx.branch, { tables: 6 });
  tables = await Table.find({ branch: ctx.branch._id }).sort({ number: 1 });
  [owner, manager, chef, waiter, cashier] = await Promise.all(['owner', 'manager', 'chef', 'waiter', 'cashier'].map((r) => loginAs(`${r}@spicegarden.local`)));
});

// ---------------------------------------------------------------------------------------------
describe('analytics: who can see it', () => {
  it('needs a login and the analytics permission', async () => {
    expect((await request(app).get('/api/analytics/overview')).status).toBe(401);
    for (const who of [chef, waiter, cashier]) {
      expect((await get(who, '/api/analytics/overview')).status).toBe(403);
      expect((await get(who, '/api/expenses')).status).toBe(403);
      expect((await get(who, '/api/analytics/reports/sales-daily?format=csv')).status).toBe(403);
    }
    expect((await get(manager, '/api/analytics/overview')).status).toBe(200);
    expect((await get(owner, '/api/expenses')).status).toBe(200);
  });

  it('rejects impossible periods and unknown names', async () => {
    expect((await get(owner, `/api/analytics/overview?${range(day(0), day(-3))}`)).status).toBe(400);
    expect((await get(owner, `/api/analytics/overview?${range(day(-2000), day(0))}`)).status).toBe(400);
    expect((await get(owner, '/api/analytics/overview?from=yesterday')).status).toBe(400);
    expect((await get(owner, '/api/analytics/overview?branch=nope')).status).toBe(400);
    expect((await get(owner, '/api/analytics/breakdown?kind=secrets')).status).toBe(400);
    expect((await get(owner, '/api/analytics/reports/not-a-report')).status).toBe(404);
    expect((await get(owner, '/api/analytics/reports/tax?format=docx')).status).toBe(400);
  });
});

describe('analytics: the numbers', () => {
  it('overview adds up by hand', async () => {
    await fixture();
    const r = await get(owner, `/api/analytics/overview?${range(day(-3), day(0))}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const d = r.body.data;
    // Counted: 10500 + 23000 + 5250 billed. The cancelled, never-released and out-of-range orders are not sales.
    expect(d.sales.orders).toBe(3);
    expect(d.sales.gross).toBe(38750);
    expect(d.sales.refunds).toBe(11500);
    expect(d.sales.netSales).toBe(27250);
    // Half of the second bill was refunded, so half its tax (500) and tip (1000) are gone too.
    expect(d.sales.tax).toBe(500 + 500 + 250);
    expect(d.sales.tip).toBe(1000);
    expect(d.sales.netRevenue).toBe(27250 - 1250 - 1000);
    expect(d.sales.aov).toBe(Math.round(27250 / 3));
    // Orders that reached the kitchen: 3 counted + 1 cancelled. The unpaid prepaid order never reached it.
    expect(d.orders).toEqual({ total: 4, completed: 2, pending: 1, cancelled: 1 });
    expect(d.tables.total).toBe(6);
    expect(d.tables.available).toBe(6);
    expect(d.range).toMatchObject({ from: day(-3), to: day(0), days: 4, timezone: TZ });
  });

  it('profit is net revenue minus expenses, ignoring cancelled expenses', async () => {
    await fixture();
    await mkExpense({ category: 'rent', title: 'Rent', amount: 5000, date: at(day(-1), '00:00') });
    await mkExpense({ category: 'electricity', title: 'Power', amount: 2000, date: at(day(-2), '00:00') });
    await mkExpense({ category: 'other', title: 'Mistake', amount: 9999, date: at(day(-1), '00:00'), voidedAt: new Date() });
    await mkExpense({ category: 'rent', title: 'Last quarter', amount: 123456, date: at(day(-80), '00:00') });
    const d = (await get(owner, `/api/analytics/overview?${range(day(-3), day(0))}`)).body.data;
    expect(d.expenses.total).toBe(7000);
    expect(d.expenses.byCategory).toEqual([{ category: 'rent', amount: 5000, count: 1 }, { category: 'electricity', amount: 2000, count: 1 }]);
    expect(d.profit).toBe(25000 - 7000);
  });

  it('splits payments into online, cash and counter-taken digital', async () => {
    await fixture();
    await mkPayment({ amount: 10500, when: at(day(-1), '12:40') });
    await mkPayment({ amount: 23000, method: 'razorpay', provider: 'razorpay', gatewayMethod: 'upi', refundedAmount: 11500, when: at(day(-1), '13:00') });
    await mkPayment({ amount: 5250, method: 'upi', provider: 'manual', when: at(day(0), '19:30') });
    await Payment.create({ restaurant: ctx.restaurant._id, branch: ctx.branch._id, amount: 777, method: 'razorpay', provider: 'razorpay', status: 'failed', capturedAt: at(day(-1), '15:00') }); // failed: not money
    const d = (await get(owner, `/api/analytics/overview?${range(day(-3), day(0))}`)).body.data;
    expect(d.payments).toMatchObject({ online: 23000, cash: 10500, counter: 5250, refunded: 11500, total: 38750 });
  });

  it('compares with the period right before it', async () => {
    await fixture();
    await mkOrder({ table: tables[0], subtotal: 4000, tax: 200, when: at(day(-5), '12:00') }); // in the previous 4-day window
    const d = (await get(owner, `/api/analytics/overview?${range(day(-3), day(0))}`)).body.data;
    expect(d.previous).toMatchObject({ orders: 1, netSales: 4200 });
  });

  it('series fills quiet days and groups by day, week, month and year', async () => {
    await fixture();
    const s = (await get(owner, `/api/analytics/sales?${range(day(-2), day(0))}&granularity=day`)).body.data;
    expect(s.points.map((p) => p.key)).toEqual([day(-2), day(-1), day(0)]);
    expect(s.points.map((p) => p.orders)).toEqual([0, 2, 1]);
    expect(s.points[1]).toMatchObject({ gross: 33500, refunds: 11500, netSales: 22000 });
    expect(s.points[0].netSales).toBe(0);

    const w = (await get(owner, `/api/analytics/sales?${range(day(-20), day(0))}&granularity=week`)).body.data;
    expect(w.points.every((p) => new Date(`${p.key}T00:00:00Z`).getUTCDay() === 1)).toBe(true); // weeks start on Monday
    expect(w.points.reduce((a, p) => a + p.orders, 0)).toBe(3);

    const m = (await get(owner, `/api/analytics/sales?${range(day(-30), day(0))}&granularity=month`)).body.data;
    expect(m.points.every((p) => /^\d{4}-\d{2}$/.test(p.key))).toBe(true);
    expect(m.points.reduce((a, p) => a + p.orders, 0)).toBe(3);

    const y = (await get(owner, `/api/analytics/sales?${range(day(-30), day(0))}&granularity=year`)).body.data;
    expect(y.points.reduce((a, p) => a + p.netSales, 0)).toBe(27250);
    // With no granularity the server picks one that suits the length of the period.
    expect((await get(owner, `/api/analytics/sales?${range(day(-3), day(0))}`)).body.data.granularity).toBe('day');
    expect((await get(owner, `/api/analytics/sales?${range(day(-200), day(0))}`)).body.data.granularity).toBe('week');
    expect((await get(owner, `/api/analytics/sales?${range(day(-600), day(0))}`)).body.data.granularity).toBe('month');
  });

  it('uses the restaurant time zone, not UTC, to decide which day an order belongs to', async () => {
    // 00:15 local on D is 18:45 UTC on D-1; 23:50 local on D is 18:20 UTC on D.
    await mkOrder({ table: tables[0], subtotal: 1000, when: at(day(-1), '00:15') });
    await mkOrder({ table: tables[0], subtotal: 2000, when: at(day(-1), '23:50') });
    const s = (await get(owner, `/api/analytics/sales?${range(day(-2), day(-1))}&granularity=day`)).body.data;
    expect(s.points.map((p) => p.orders)).toEqual([0, 2]);
    const h = (await get(owner, `/api/analytics/breakdown?kind=hours&${range(day(-2), day(-1))}`)).body.data.rows;
    expect(h).toHaveLength(24);
    expect(h[0].orders).toBe(1);
    expect(h[23].orders).toBe(1);
  });

  it('revenue vs expenses lines up by day and totals match', async () => {
    await fixture();
    await mkExpense({ category: 'rent', title: 'Rent', amount: 5000, date: at(day(-1), '00:00') });
    const r = (await get(owner, `/api/analytics/revenue-vs-expenses?${range(day(-2), day(0))}`)).body.data;
    expect(r.points.map((p) => p.expenses)).toEqual([0, 5000, 0]);
    expect(r.points.map((p) => p.revenue)).toEqual([0, 20000, 5000]); // 22000 net sales - 1000 tax - 1000 tip, then 5250 - 250 tax
    expect(r.totals.revenue).toBe(25000);
    expect(r.totals.profit).toBe(20000);
  });

  it('breakdowns: categories, items, payments, hours, tables', async () => {
    await fixture();
    await mkPayment({ amount: 10500, when: at(day(-1), '12:40') });
    await mkPayment({ amount: 23000, method: 'razorpay', provider: 'razorpay', gatewayMethod: 'upi', refundedAmount: 11500, when: at(day(-1), '13:00') });
    const q = range(day(-3), day(0));
    const cat = (await get(owner, `/api/analytics/breakdown?kind=categories&${q}`)).body.data.rows;
    expect(cat).toEqual([
      expect.objectContaining({ category: 'Pizza', quantity: 2, sales: 20000 }), // the cancelled order's pizza is not counted
      expect.objectContaining({ category: 'Beverages', quantity: 3, sales: 15000 }),
    ]);
    const items = (await get(owner, `/api/analytics/breakdown?kind=items&limit=1&${q}`)).body.data.rows;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ name: 'Margherita Pizza', quantity: 2, sales: 20000 });
    const pay = (await get(owner, `/api/analytics/breakdown?kind=payments&${q}`)).body.data.rows;
    expect(pay.find((p) => p.method === 'upi')).toMatchObject({ amount: 23000, refunded: 11500, net: 11500, count: 1 });
    expect(pay.find((p) => p.method === 'cash')).toMatchObject({ amount: 10500 });
    const hours = (await get(owner, `/api/analytics/breakdown?kind=hours&${q}`)).body.data.rows;
    expect(hours[12]).toMatchObject({ orders: 2, netSales: 33500 - 11500 });
    expect(hours[19]).toMatchObject({ orders: 1, netSales: 5250 });
    expect(hours.reduce((a, h) => a + h.orders, 0)).toBe(3);
    await TableSession.create({ restaurant: ctx.restaurant._id, branch: ctx.branch._id, table: tables[0]._id, status: 'closed', startedAt: at(day(-1), '12:00'), closedAt: at(day(-1), '12:45') });
    const t = (await get(owner, `/api/analytics/breakdown?kind=tables&${q}`)).body.data.rows;
    expect(t[0]).toMatchObject({ number: 1, orders: 2, netSales: 22000, sessions: 1, avgMinutes: 45 });
    expect(t[1]).toMatchObject({ number: 2, orders: 1, netSales: 5250 });
  });

  it('counts customers served and new customers', async () => {
    const { Customer } = await import('../src/models/index.js');
    const c1 = await Customer.create({ restaurant: ctx.restaurant._id, phone: '9000000001', name: 'A' });
    const c2 = await Customer.create({ restaurant: ctx.restaurant._id, phone: '9000000002', name: 'B' });
    await mkOrder({ table: tables[0], subtotal: 1000, when: at(day(-1), '12:00'), customer: c1._id });
    await mkOrder({ table: tables[0], subtotal: 1000, when: at(day(-1), '13:00'), customer: c1._id });
    await mkOrder({ table: tables[1], subtotal: 1000, when: at(day(-1), '14:00'), customer: c2._id });
    const d = (await get(owner, `/api/analytics/overview?${range(day(-3), day(0))}`)).body.data;
    expect(d.customers.served).toBe(2);
    expect(d.customers.total).toBe(2);
    expect(d.customers.new).toBe(2);
  });

  it('counts low and out-of-stock ingredients', async () => {
    const { Ingredient, Inventory } = await import('../src/models/index.js');
    const mk = async (name, quantity, reorderLevel) => { const i = await Ingredient.create({ restaurant: ctx.restaurant._id, name, unit: 'kg' }); await Inventory.create({ restaurant: ctx.restaurant._id, branch: ctx.branch._id, ingredient: i._id, quantity, reorderLevel }); };
    await mk('Fine', 9000, 1000); await mk('Low', 800, 1000); await mk('Out', 0, 1000); await mk('Untracked', 50, 0);
    const d = (await get(owner, `/api/analytics/overview?${range(day(-1), day(0))}`)).body.data;
    expect(d.lowStock).toEqual({ low: 1, out: 1 });
  });
});

// ---------------------------------------------------------------------------------------------
describe('expenses', () => {
  it('create, list with filters and a summary, edit, cancel', async () => {
    const r = await post(manager, '/api/expenses', { branch: branchId(), category: 'rent', title: 'December rent', amount: 4500000, vendor: 'Landlord', paymentMethod: 'bank' });
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.data).toMatchObject({ category: 'rent', amount: 4500000, source: 'manual', editable: true });
    await post(manager, '/api/expenses', { category: 'electricity', title: 'Power bill', amount: 123456, date: day(-1) });
    await post(manager, '/api/expenses', { category: 'maintenance', title: 'Fix the oven', amount: 50000, date: day(-2) });

    const all = (await get(manager, `/api/expenses?${range(day(-5), day(0))}`)).body;
    expect(all.data).toHaveLength(3);
    expect(all.summary).toMatchObject({ total: 4500000 + 123456 + 50000, count: 3 });
    expect(all.data[0].title).toBe('December rent'); // newest first
    expect((await get(manager, `/api/expenses?category=rent&${range(day(-5), day(0))}`)).body.data).toHaveLength(1);
    expect((await get(manager, `/api/expenses?search=oven&${range(day(-5), day(0))}`)).body.data).toHaveLength(1);
    expect((await get(manager, `/api/expenses?search=${encodeURIComponent('.*')}&${range(day(-5), day(0))}`)).body.data).toHaveLength(0); // text is not a pattern
    const page = (await get(manager, `/api/expenses?limit=2&page=2&${range(day(-5), day(0))}`)).body;
    expect(page.data).toHaveLength(1);
    expect(page.meta.total).toBe(3);

    const id = r.body.data._id;
    const up = await patch(manager, `/api/expenses/${id}`, { amount: 4600000, note: 'Raised' });
    expect(up.status).toBe(200);
    expect(up.body.data.amount).toBe(4600000);
    const v = await post(manager, `/api/expenses/${id}/void`, { reason: 'Entered twice' });
    expect(v.status).toBe(200);
    expect(v.body.data.voidedAt).toBeTruthy();
    expect((await patch(manager, `/api/expenses/${id}`, { amount: 1 })).status).toBe(409);
    expect((await post(manager, `/api/expenses/${id}/void`, { reason: 'again please' })).status).toBe(409);
    const after = (await get(manager, `/api/expenses?${range(day(-5), day(0))}`)).body;
    expect(after.data).toHaveLength(2);
    expect(after.summary.total).toBe(123456 + 50000);
    const withVoided = (await get(manager, `/api/expenses?includeVoided=true&${range(day(-5), day(0))}`)).body;
    expect(withVoided.data).toHaveLength(3);
    expect(withVoided.summary.total).toBe(123456 + 50000); // cancelled rows are listed but never summed
    const logs = await AuditLog.find({ action: { $in: ['expense.create', 'expense.update', 'expense.void'] } }).lean();
    expect(logs.map((l) => l.action).sort()).toEqual(['expense.create', 'expense.create', 'expense.create', 'expense.update', 'expense.void']);
  });

  it('validates the input', async () => {
    const bad = (body) => post(manager, '/api/expenses', { category: 'rent', title: 'Rent', amount: 1000, ...body });
    expect((await bad({ amount: 0 })).status).toBe(400);
    expect((await bad({ amount: 10.5 })).status).toBe(400);
    expect((await bad({ amount: -5 })).status).toBe(400);
    expect((await bad({ category: 'yacht' })).status).toBe(400);
    expect((await bad({ title: 'x' })).status).toBe(400);
    expect((await bad({ date: day(3) })).status).toBe(400); // future
    expect((await bad({ date: '31-12-2026' })).status).toBe(400);
    expect((await post(manager, '/api/expenses/not-an-id/void', { reason: 'abc' })).status).toBe(400);
    const e = (await bad({})).body.data;
    expect((await post(manager, `/api/expenses/${e._id}/void`, { reason: 'x' })).status).toBe(400); // a reason is needed
    expect((await patch(manager, `/api/expenses/${e._id}`, {})).status).toBe(400);
  });

  it('salary payments and received purchase orders book their own expense and cannot be edited here', async () => {
    const w = String((await User.findOne({ email: 'waiter@spicegarden.local' }))._id);
    await patch(owner, `/api/employees/${w}`, { salary: 3000000 });
    const month = todayStr().slice(0, 7);
    const pay = await post(manager, '/api/employees/payroll/pay', { userId: w, month, amount: 2500000 });
    expect(pay.status, JSON.stringify(pay.body)).toBe(201);

    const sup = (await post(manager, '/api/inventory/suppliers', { name: 'Fresh Farms' })).body.data;
    const ing = (await post(manager, '/api/inventory/ingredients', { name: 'Flour', unit: 'kg' })).body.data;
    const po = (await post(manager, '/api/inventory/purchases', { branch: branchId(), supplier: String(sup._id), lines: [{ ingredient: String(ing._id), quantity: 10, unitPrice: 4500 }] })).body.data;
    expect((await post(manager, `/api/inventory/purchases/${po._id}/receive`)).status).toBe(200);
    expect((await post(manager, `/api/inventory/purchases/${po._id}/receive`)).status).toBe(409); // still only one expense

    const list = (await get(manager, `/api/expenses?${range(day(-1), day(1))}`)).body.data;
    const salary = list.find((e) => e.source === 'salary');
    const purchase = list.find((e) => e.source === 'purchase');
    expect(salary).toMatchObject({ category: 'salary', amount: 2500000, editable: false });
    expect(purchase).toMatchObject({ category: 'raw_material', amount: 45000, editable: false });
    expect(list.filter((e) => e.source === 'purchase')).toHaveLength(1);
    expect((await patch(manager, `/api/expenses/${salary._id}`, { amount: 1 })).status).toBe(409);
    expect((await post(manager, `/api/expenses/${purchase._id}/void`, { reason: 'wrong one' })).status).toBe(409);
    expect((await get(manager, `/api/expenses?source=salary&${range(day(-1), day(1))}`)).body.data).toHaveLength(1);
  });
});

// ---------------------------------------------------------------------------------------------
describe('multi-branch: strict separation and a combined view', () => {
  let second; let branchMgr;
  beforeEach(async () => {
    second = await Branch.create({ restaurant: ctx.restaurant._id, name: 'Lake Road', code: 'LKR' });
    await User.create({ name: 'Lake Manager', email: 'lake@spicegarden.local', role: 'manager', restaurant: ctx.restaurant._id, branches: [second._id], passwordHash: await hashPassword('Password@123') });
    branchMgr = await loginAs('lake@spicegarden.local');
    await fixture();
    const t = await Table.create({ restaurant: ctx.restaurant._id, branch: second._id, number: 1, capacity: 4, qrToken: 'tok-lake-1' });
    await mkOrder({ branch: second, table: t, subtotal: 40000, tax: 2000, when: at(day(-1), '20:00') });
    await Expense.create({ restaurant: ctx.restaurant._id, branch: second._id, category: 'rent', title: 'Lake rent', amount: 10000, date: at(day(-1), '00:00'), source: 'manual' });
  });

  it('the owner can look at one branch or at all of them', async () => {
    const q = range(day(-3), day(0));
    const one = (await get(owner, `/api/analytics/overview?branch=${branchId()}&${q}`)).body.data;
    expect(one.sales.netSales).toBe(27250);
    const lake = (await get(owner, `/api/analytics/overview?branch=${second._id}&${q}`)).body.data;
    expect(lake.sales.netSales).toBe(42000);
    expect(lake.expenses.total).toBe(10000);
    const all = (await get(owner, `/api/analytics/overview?branch=all&${q}`)).body.data;
    expect(all.sales.netSales).toBe(27250 + 42000);
    expect(all.branches).toHaveLength(2);
    const noParam = (await get(owner, `/api/analytics/overview?${q}`)).body.data;
    expect(noParam.sales.netSales).toBe(27250 + 42000); // no branch means all of them for an owner
  });

  it('the comparison lists every branch and its parts add up to the total', async () => {
    const r = (await get(owner, `/api/analytics/branches?${range(day(-3), day(0))}`)).body.data;
    expect(r.rows.map((x) => x.branch.name).sort()).toEqual(['Lake Road', 'Main Branch']);
    const lake = r.rows.find((x) => x.branch.name === 'Lake Road');
    expect(lake).toMatchObject({ orders: 1, netSales: 42000, netRevenue: 40000, expenses: 10000, profit: 30000 });
    for (const k of ['orders', 'netSales', 'netRevenue', 'expenses', 'profit']) expect(r.rows.reduce((a, x) => a + x[k], 0)).toBe(r.totals[k]);
  });

  it('a branch manager only ever sees their own branch', async () => {
    const q = range(day(-3), day(0));
    const mine = await get(branchMgr, `/api/analytics/overview?${q}`);
    expect(mine.body.data.sales.netSales).toBe(42000); // "all" means "all of mine"
    expect(mine.body.data.branches).toHaveLength(1);
    expect((await get(branchMgr, `/api/analytics/overview?branch=all&${q}`)).body.data.sales.netSales).toBe(42000);
    expect((await get(branchMgr, `/api/analytics/overview?branch=${branchId()}&${q}`)).status).toBe(403);
    expect((await get(branchMgr, `/api/analytics/breakdown?kind=items&branch=${branchId()}&${q}`)).status).toBe(403);
    expect((await get(branchMgr, `/api/analytics/reports/expenses?branch=${branchId()}&${q}`)).status).toBe(403);
    expect((await get(branchMgr, `/api/expenses?branch=${branchId()}&${q}`)).status).toBe(403);
    expect((await post(branchMgr, '/api/expenses', { branch: branchId(), category: 'rent', title: 'Sneaky', amount: 100 })).status).toBe(403);
    const exp = (await get(branchMgr, `/api/expenses?${q}`)).body;
    expect(exp.data.map((e) => e.title)).toEqual(['Lake rent']);
    const cmp = (await get(branchMgr, `/api/analytics/branches?${q}`)).body.data;
    expect(cmp.rows).toHaveLength(1);
    const rep = (await get(branchMgr, `/api/analytics/reports/branch-summary?${q}`)).body.data;
    expect(rep.rows.map((r) => r.name)).toEqual(['Lake Road']);
  });

  it('another restaurant sees nothing of this one', async () => {
    const other = await Restaurant.create({ name: 'Elsewhere', slug: 'elsewhere' });
    const ob = await Branch.create({ restaurant: other._id, name: 'Only', code: 'ONL' });
    await User.create({ name: 'Rival', email: 'rival@else.local', role: 'owner', restaurant: other._id, passwordHash: await hashPassword('Password@123') });
    const rival = await loginAs('rival@else.local');
    const q = range(day(-3), day(0));
    const o = (await get(rival, `/api/analytics/overview?${q}`)).body.data;
    expect(o.sales.orders).toBe(0);
    expect(o.branches.map((b) => String(b._id))).toEqual([String(ob._id)]);
    expect((await get(rival, `/api/analytics/overview?branch=${branchId()}&${q}`)).status).toBeGreaterThanOrEqual(403);
    expect((await get(rival, `/api/expenses?${q}`)).body.data).toEqual([]);
    const id = (await Expense.findOne({ title: 'Lake rent' }))._id;
    expect((await post(rival, `/api/expenses/${id}/void`, { reason: 'not yours' })).status).toBe(404);
  });
});

// ---------------------------------------------------------------------------------------------
describe('reports and exports', () => {
  const q = () => range(day(-3), day(0));

  async function withInvoices() {
    const mk = (extra) => Invoice.create({ restaurant: ctx.restaurant._id, branch: ctx.branch._id, type: 'invoice', subtotal: 10000, discount: 0, taxes: [{ name: 'CGST', rateBp: 250, amount: 250 }, { name: 'SGST', rateBp: 250, amount: 250 }], taxTotal: 500, grandTotal: 10500, ...extra });
    await mk({ invoiceNo: 'INV-1' });
    await mk({ invoiceNo: 'INV-2', subtotal: 20000, taxes: [{ name: 'CGST', rateBp: 600, amount: 600 }, { name: 'SGST', rateBp: 600, amount: 600 }], taxTotal: 1200, grandTotal: 21200 });
    await mk({ invoiceNo: 'CN-1', type: 'credit_note', subtotal: 5000, taxes: [{ name: 'CGST', rateBp: 250, amount: 125 }, { name: 'SGST', rateBp: 250, amount: 125 }], taxTotal: 250, grandTotal: 5250 });
    await Invoice.create({ restaurant: ctx.restaurant._id, branch: ctx.branch._id, type: 'invoice', invoiceNo: 'INV-OLD', subtotal: 99999, taxes: [{ name: 'CGST', rateBp: 250, amount: 999 }], taxTotal: 999, grandTotal: 1 });
    await Invoice.collection.updateOne({ invoiceNo: 'INV-OLD' }, { $set: { createdAt: at(day(-60), '12:00') } });
  }

  it('lists the available reports', async () => {
    const list = (await get(manager, '/api/analytics/reports')).body.data;
    expect(list.map((r) => r.key)).toEqual(['sales-daily', 'item-sales', 'category-sales', 'payments', 'expenses', 'tax', 'profit-loss', 'branch-summary']);
  });

  it('every report builds and has matching columns and rows', async () => {
    await fixture(); await withInvoices();
    await mkPayment({ amount: 10500, when: at(day(-1), '12:40') });
    await mkExpense({ category: 'rent', title: 'Rent', amount: 5000, date: at(day(-1), '00:00') });
    for (const key of ['sales-daily', 'item-sales', 'category-sales', 'payments', 'expenses', 'tax', 'profit-loss', 'branch-summary']) {
      const r = await get(manager, `/api/analytics/reports/${key}?${q()}`);
      expect(r.status, `${key}: ${JSON.stringify(r.body)}`).toBe(200);
      const d = r.body.data;
      expect(d.title).toBeTruthy();
      expect(d.subtitle).toContain('Main Branch');
      expect(d.subtitle).toContain(TZ);
      expect(d.columns.length).toBeGreaterThan(1);
      for (const row of d.rows) expect(row[d.columns[0].key]).toBeDefined();
      expect(d.totals).toBeTruthy();
    }
  });

  it('sales summary totals equal the overview', async () => {
    await fixture();
    const rep = (await get(manager, `/api/analytics/reports/sales-daily?${q()}&granularity=day`)).body.data;
    const ov = (await get(manager, `/api/analytics/overview?${q()}`)).body.data;
    expect(rep.totals).toMatchObject({ orders: ov.sales.orders, gross: ov.sales.gross, netSales: ov.sales.netSales, netRevenue: ov.sales.netRevenue });
    expect(rep.rows.reduce((a, r) => a + r.netSales, 0)).toBe(ov.sales.netSales);
    expect(rep.rows).toHaveLength(4);
  });

  it('the tax report nets credit notes off invoices, by component and rate', async () => {
    await withInvoices();
    const d = (await get(manager, `/api/analytics/reports/tax?${q()}`)).body.data;
    const by = Object.fromEntries(d.rows.map((r) => [`${r.name} ${r.rate}`, r]));
    expect(by['CGST 2.5']).toMatchObject({ collected: 250, reversed: 125, net: 125 });
    expect(by['SGST 2.5']).toMatchObject({ collected: 250, reversed: 125, net: 125 });
    expect(by['CGST 6']).toMatchObject({ collected: 600, net: 600 });
    expect(d.totals).toMatchObject({ collected: 1700, reversed: 250, net: 1450 });
    expect(d.notes.join(' ')).toContain('2 invoices and 1 credit notes'); // the old invoice is outside the period
    expect(d.notes.join(' ')).toContain('Rs. 250.00'); // (10000 + 20000 - 5000) paise of taxable value
  });

  it('profit & loss matches the dashboard profit', async () => {
    await fixture();
    await mkExpense({ category: 'rent', title: 'Rent', amount: 5000, date: at(day(-1), '00:00') });
    await mkExpense({ category: 'electricity', title: 'Power', amount: 2000, date: at(day(-1), '00:00') });
    const pl = (await get(manager, `/api/analytics/reports/profit-loss?${q()}`)).body.data;
    const ov = (await get(manager, `/api/analytics/overview?${q()}`)).body.data;
    expect(pl.totals.amount).toBe(ov.profit);
    expect(pl.totals.amount).toBe(25000 - 7000);
    const line = (name) => pl.rows.find((r) => r.line === name);
    expect(line('Billed to customers (gross sales)').amount).toBe(38750);
    expect(line('Less: refunds').amount).toBe(-11500);
    expect(line('Net revenue').amount).toBe(25000);
    expect(line('Expense: Rent').amount).toBe(-5000);
    expect(line('Total expenses').amount).toBe(-7000);
    expect(pl.totals.share).toBeCloseTo((18000 / 25000) * 100, 5);
  });

  it('CSV: UTF-8 with a byte-order mark, money in rupees, safe against spreadsheet formulas', async () => {
    await mkExpense({ category: 'other', title: '=HYPERLINK("http://evil.example","click")', vendor: '+91 Traders, "Best"', amount: 123456, date: at(day(-1), '00:00') });
    await mkExpense({ category: 'other', title: 'Plain, with comma', amount: 100, date: at(day(-1), '00:00') });
    const r = await get(manager, `/api/analytics/reports/expenses?${q()}&format=csv`).buffer(true).parse((res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('text/csv');
    expect(r.headers['content-disposition']).toBe(`attachment; filename="expenses_${day(-3)}_${day(0)}.csv"`);
    const text = r.body.toString('utf8');
    expect(text.charCodeAt(0)).toBe(0xfeff);
    const lines = text.slice(1).trim().split('\r\n');
    expect(lines[0]).toBe('Date,Category,Description,Vendor,Paid by,Source,Amount');
    expect(text).toContain(`"'=HYPERLINK(""http://evil.example"",""click"")"`); // apostrophe defuses the formula, quotes are doubled
    expect(text).toContain(`"'+91 Traders, ""Best"""`);
    expect(text).toContain('"Plain, with comma"');
    expect(text).toContain(',1234.56');
    expect(lines.at(-1)).toMatch(/^Total,.*,1235\.56$/); // 1234.56 + 1.00
  });

  function unzip(buf) {
    const eocd = buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
    const count = buf.readUInt16LE(eocd + 10); let p = buf.readUInt32LE(eocd + 16);
    const files = {};
    for (let i = 0; i < count; i += 1) {
      const method = buf.readUInt16LE(p + 10); const crc = buf.readUInt32LE(p + 16); const csize = buf.readUInt32LE(p + 20); const size = buf.readUInt32LE(p + 24);
      const nlen = buf.readUInt16LE(p + 28); const off = buf.readUInt32LE(p + 42); const name = buf.toString('utf8', p + 46, p + 46 + nlen);
      const lh = off + 30 + buf.readUInt16LE(off + 26) + buf.readUInt16LE(off + 28);
      const data = method === 8 ? zlib.inflateRawSync(buf.subarray(lh, lh + csize)) : buf.subarray(lh, lh + csize);
      expect(data.length).toBe(size);
      expect(zlib.crc32(data) >>> 0).toBe(crc);
      files[name] = data.toString('utf8');
      p += 46 + nlen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    }
    return files;
  }
  const bin = (res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); };

  it('Excel: a valid zip with the expected parts, numbers as numbers, text never as a formula', async () => {
    await fixture();
    await mkExpense({ category: 'other', title: '=1+1 & <b>"x"</b>', amount: 250, date: at(day(-1), '00:00') });
    const sales = await get(manager, `/api/analytics/reports/sales-daily?${q()}&format=xlsx`).buffer(true).parse(bin);
    expect(sales.status).toBe(200);
    expect(sales.headers['content-type']).toContain('spreadsheetml.sheet');
    expect(sales.body.subarray(0, 2).toString()).toBe('PK');
    const f = unzip(sales.body);
    expect(Object.keys(f).sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']);
    const sheet = f['xl/worksheets/sheet1.xml'];
    expect(sheet).toContain('Sales summary');
    expect(sheet).toContain('<v>272.5</v>'); // net sales Rs. 272.50 stored as a number, not text
    expect(sheet).toContain('<pane ySplit="5"'); // title, subtitle, one note and a blank line, then the header row stays visible
    expect(sheet).not.toContain('<f>');
    const ex = unzip((await get(manager, `/api/analytics/reports/expenses?${q()}&format=xlsx`).buffer(true).parse(bin)).body)['xl/worksheets/sheet1.xml'];
    expect(ex).toContain('=1+1 &amp; &lt;b&gt;&quot;x&quot;&lt;/b&gt;'); // escaped, and stored as text
    expect(ex).not.toContain('<f>');
  });

  it('PDF: a real PDF with the report on it', async () => {
    await fixture();
    const r = await get(manager, `/api/analytics/reports/sales-daily?${q()}&format=pdf`).buffer(true).parse(bin);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('application/pdf');
    expect(r.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(r.body.toString('latin1')).toContain('%%EOF');
    expect(r.body.length).toBeGreaterThan(1500);
    const empty = await get(manager, `/api/analytics/reports/expenses?${q()}&format=pdf`).buffer(true).parse(bin);
    expect(empty.status).toBe(200); // an empty period still produces a valid file
    expect(empty.body.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('a long report paginates in the PDF instead of running off the page', async () => {
    for (let i = 0; i < 90; i += 1) await mkExpense({ category: 'other', title: `Item ${i}`, amount: 100 + i, date: at(day(-1), '00:00') });
    const r = await get(manager, `/api/analytics/reports/expenses?${q()}&format=pdf`).buffer(true).parse(bin);
    const pages = (r.body.toString('latin1').match(/\/Type \/Page\b/g) || []).length;
    expect(pages).toBeGreaterThanOrEqual(3);
  });

  it('exports are written to the audit log and never cached', async () => {
    const r = await get(manager, `/api/analytics/reports/payments?${q()}&format=csv`);
    expect(r.headers['cache-control']).toBe('no-store');
    const log = await AuditLog.findOne({ action: 'report.export' }).lean();
    expect(log.meta).toMatchObject({ report: 'payments', format: 'csv' });
  });
});
