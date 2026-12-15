import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app, seeded, loginAs, authed } from './helpers.js';
import { seedMenu } from '../src/seed/menu.seed.js';
import { hashPassword } from '../src/services/auth.service.js';
import { Attendance, Branch, Employee, Expense, Ingredient, Inventory, MenuItem, MenuVariant, Notification, Order, OrderItem, Restaurant, StockMovement, Table, User } from '../src/models/index.js';
import { consumeForOrder, settleInventory } from '../src/services/inventory.service.js';

let ctx; let owner; let manager; let chef; let waiter; let cashier; let tables; let key = 0;
const as = (t) => authed(t.token);
const idem = () => `p7-key-${Date.now()}-${++key}`;
const mid = async (name) => String((await MenuItem.findOne({ name }).lean())._id);
const variant = async (itemName, name) => String((await MenuVariant.findOne({ menuItem: await mid(itemName), name }).lean())._id);
const branchId = () => String(ctx.branch._id);

async function staffOrder(actor, body) { return request(app).post('/api/orders/staff').set(as(actor)).set('Idempotency-Key', idem()).send(body); }
async function orderPizzas(actor, table, size = 'Large', qty = 2) {
  const res = await staffOrder(actor, { type: 'dine_in', tableId: String(table._id), items: [{ menuItem: await mid('Margherita Pizza'), size: await variant('Margherita Pizza', size), quantity: qty }] });
  expect(res.status).toBe(201);
  return res.body.data;
}
const setStatus = (actor, id, status) => request(app).patch(`/api/orders/${id}/status`).set(as(actor)).send({ status });
const get = (actor, url) => request(app).get(url).set(as(actor));
const post = (actor, url, body) => request(app).post(url).set(as(actor)).send(body);
const put = (actor, url, body) => request(app).put(url).set(as(actor)).send(body);

async function ingredient(name, unit, extra = {}) {
  const r = await post(manager, '/api/inventory/ingredients', { name, unit, ...extra });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return r.body.data;
}
async function stockOf(ing) {
  const rows = (await get(manager, `/api/inventory/stock?branch=${branchId()}`)).body.data.rows;
  return rows.find((r) => String(r.ingredient._id) === String(ing._id));
}
async function receive(ing, quantity, { unitPrice = 10000, expiryDate } = {}) {
  const sup = (await post(manager, '/api/inventory/suppliers', { name: `Supplier ${++key}` })).body.data;
  const po = await post(manager, '/api/inventory/purchases', { branch: branchId(), supplier: String(sup._id), lines: [{ ingredient: String(ing._id), quantity, unitPrice, ...(expiryDate && { expiryDate }) }] });
  expect(po.status, JSON.stringify(po.body)).toBe(201);
  const rc = await post(manager, `/api/inventory/purchases/${po.body.data._id}/receive`);
  expect(rc.status, JSON.stringify(rc.body)).toBe(200);
  return rc.body.data;
}
async function recipe(itemName, lines, deductAt = 'preparing') {
  const r = await put(manager, `/api/inventory/recipes/${await mid(itemName)}`, { deductAt, lines });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
  return r.body.data;
}

beforeEach(async () => {
  ctx = await seeded();
  await seedMenu(ctx.restaurant, ctx.branch, { tables: 6 });
  tables = await Table.find({ branch: ctx.branch._id }).sort({ number: 1 });
  [owner, manager, chef, waiter, cashier] = await Promise.all(['owner', 'manager', 'chef', 'waiter', 'cashier'].map((r) => loginAs(`${r}@spicegarden.local`)));
});

// ---------------------------------------------------------------------------------------------
describe('inventory: ingredients, suppliers and purchase orders', () => {
  it('managers manage ingredients; the kitchen can look but not change; cashiers have no access', async () => {
    const cheese = await ingredient('Mozzarella', 'kg', { purchasePrice: 40000 });
    expect(cheese).toMatchObject({ name: 'Mozzarella', unit: 'kg', purchasePrice: 40000 });
    expect((await post(manager, '/api/inventory/ingredients', { name: 'Mozzarella', unit: 'kg' })).status).toBe(409);
    expect((await post(manager, '/api/inventory/ingredients', { name: 'Salt', unit: 'bags' })).status).toBe(400);
    expect((await get(chef, `/api/inventory/stock?branch=${branchId()}`)).status).toBe(200);
    expect((await post(chef, '/api/inventory/ingredients', { name: 'Flour', unit: 'kg' })).status).toBe(403);
    expect((await get(cashier, `/api/inventory/stock?branch=${branchId()}`)).status).toBe(403);
    expect((await get(waiter, '/api/inventory/suppliers')).status).toBe(403);
  });

  it('a purchase order goes draft -> ordered -> received once; receiving adds stock, expiry and the latest price', async () => {
    const cheese = await ingredient('Mozzarella', 'kg', { purchasePrice: 40000 });
    const sup = (await post(manager, '/api/inventory/suppliers', { name: 'Dairy Fresh', gstin: '27ABCDE1234F1Z5' })).body.data;
    expect((await post(manager, '/api/inventory/suppliers', { name: 'Bad GST', gstin: '123' })).status).toBe(400);
    const expiry = new Date(Date.now() + 10 * 86400_000).toISOString();
    const po = (await post(manager, '/api/inventory/purchases', { branch: branchId(), supplier: String(sup._id), lines: [{ ingredient: String(cheese._id), quantity: 2.5, unitPrice: 42000, expiryDate: expiry }] })).body.data;
    expect(po).toMatchObject({ poNumber: 'PO-0001', status: 'draft', total: 105000 });
    expect((await post(manager, `/api/inventory/purchases/${po._id}/order`)).body.data.status).toBe('ordered');
    expect((await request(app).patch(`/api/inventory/purchases/${po._id}`).set(as(manager)).send({ note: 'x' })).status).toBe(409); // only drafts are editable
    const rc = await post(manager, `/api/inventory/purchases/${po._id}/receive`);
    expect(rc.body.data.status).toBe('received');
    expect((await post(manager, `/api/inventory/purchases/${po._id}/receive`)).status).toBe(409); // never receive twice
    expect((await post(manager, `/api/inventory/purchases/${po._id}/cancel`)).status).toBe(409);
    const row = await stockOf(cheese);
    expect(row).toMatchObject({ quantity: 2.5, status: 'ok', value: 105000 });
    expect(row.ingredient.purchasePrice).toBe(42000);
    expect(new Date(row.nextExpiry).toISOString()).toBe(expiry);
    const ledger = (await get(manager, `/api/inventory/movements?branch=${branchId()}`)).body.data;
    expect(ledger[0]).toMatchObject({ type: 'purchase', quantity: 2.5, balanceAfter: 2.5, note: 'PO-0001' });
    expect((await post(manager, '/api/inventory/purchases', { branch: branchId(), supplier: String(sup._id), lines: [{ ingredient: String(cheese._id), quantity: 1.2345, unitPrice: 1 }] })).status).toBe(400); // at most 3 decimals
  });

  it('a second restaurant\'s data cannot be reached', async () => {
    const other = await Restaurant.create({ name: 'Other Place', slug: 'other-place' });
    const foreign = await Ingredient.create({ restaurant: other._id, name: 'Secret Sauce', unit: 'l' });
    expect((await post(manager, '/api/inventory/adjust', { branch: branchId(), ingredient: String(foreign._id), newQuantity: 5, reason: 'try it' })).status).toBe(404);
    const sup = (await post(manager, '/api/inventory/suppliers', { name: 'Mine' })).body.data;
    expect((await post(manager, '/api/inventory/purchases', { branch: branchId(), supplier: String(sup._id), lines: [{ ingredient: String(foreign._id), quantity: 1, unitPrice: 1 }] })).status).toBe(400);
  });
});

// ---------------------------------------------------------------------------------------------
describe('inventory: recipes and automatic deduction', () => {
  let cheese; let base; let sauce;
  beforeEach(async () => {
    cheese = await ingredient('Mozzarella', 'kg', { purchasePrice: 40000 });
    base = await ingredient('Pizza base', 'pcs', { purchasePrice: 2500 });
    sauce = await ingredient('Tomato sauce', 'l', { purchasePrice: 15000 });
    await receive(cheese, 10, { unitPrice: 40000 });
    await receive(base, 40, { unitPrice: 2500 });
    await receive(sauce, 5, { unitPrice: 15000 });
    await recipe('Margherita Pizza', [
      { ingredient: String(cheese._id), quantity: 0.1, size: 'Small' }, { ingredient: String(cheese._id), quantity: 0.2, size: 'Large' },
      { ingredient: String(base._id), quantity: 1 }, { ingredient: String(sauce._id), quantity: 0.05 },
    ]);
  });

  it('two large pizzas use the Large quantities of cheese, the bases and the sauce, once the kitchen starts them', async () => {
    const o = await orderPizzas(waiter, tables[0], 'Large', 2);
    await settleInventory();
    expect((await stockOf(cheese)).quantity).toBe(10); // recipe says "preparing": nothing yet
    expect((await setStatus(chef, o._id, 'preparing')).status).toBe(200);
    await settleInventory();
    expect((await stockOf(cheese)).quantity).toBeCloseTo(9.6, 6);
    expect((await stockOf(base)).quantity).toBe(38);
    expect((await stockOf(sauce)).quantity).toBeCloseTo(4.9, 6);
    // later transitions never deduct again
    await setStatus(chef, o._id, 'ready'); await setStatus(waiter, o._id, 'served');
    await settleInventory();
    expect((await stockOf(cheese)).quantity).toBeCloseTo(9.6, 6);
    const moves = await StockMovement.find({ type: 'consumption', order: o._id });
    expect(moves).toHaveLength(3);
    expect(moves.every((m) => m.orderItem && m.quantity < 0)).toBe(true);
  });

  it('a small pizza uses the Small quantity; a recipe due at "confirmed" deducts the moment a staff order is placed', async () => {
    await recipe('Margherita Pizza', [{ ingredient: String(cheese._id), quantity: 0.1, size: 'Small' }, { ingredient: String(cheese._id), quantity: 0.2, size: 'Large' }], 'confirmed');
    await orderPizzas(waiter, tables[1], 'Small', 3);
    await settleInventory();
    expect((await stockOf(cheese)).quantity).toBeCloseTo(9.7, 6);
  });

  it('the same line cannot be deducted twice, even when called at the same moment', async () => {
    const o = await orderPizzas(waiter, tables[0], 'Large', 1);
    await setStatus(chef, o._id, 'preparing');
    await settleInventory();
    const results = await Promise.all([1, 2, 3, 4].map(() => consumeForOrder(o._id, 'ready')));
    expect(results.reduce((a, r) => a + r.deducted, 0)).toBe(0);
    expect((await stockOf(cheese)).quantity).toBeCloseTo(9.8, 6);
    const fresh = await orderPizzas(waiter, tables[2], 'Large', 1);
    const racing = await Promise.all([1, 2, 3, 4].map(() => consumeForOrder(fresh._id, 'ready')));
    expect(racing.reduce((a, r) => a + r.deducted, 0)).toBe(1);
    expect((await stockOf(cheese)).quantity).toBeCloseTo(9.6, 6);
    expect(await StockMovement.countDocuments({ order: fresh._id, type: 'consumption' })).toBe(3);
  });

  it('stock never goes below zero: the shelf is emptied, the shortfall is recorded and a low-stock alert goes out once', async () => {
    await post(manager, '/api/inventory/adjust', { branch: branchId(), ingredient: String(cheese._id), newQuantity: 0.3, reason: 'Stocktake' });
    await put(manager, `/api/inventory/stock/${cheese._id}/reorder`, { branch: branchId(), reorderLevel: 1 });
    const o = await orderPizzas(waiter, tables[0], 'Large', 2); // needs 0.4 kg, 0.3 on hand
    await setStatus(chef, o._id, 'preparing');
    await settleInventory();
    const row = await stockOf(cheese);
    expect(row.quantity).toBe(0);
    expect(row.status).toBe('out');
    const m = await StockMovement.findOne({ order: o._id, ingredient: cheese._id });
    expect(m).toMatchObject({ quantity: -300, shortfall: 100, balanceAfter: 0 });
    const o2 = await orderPizzas(waiter, tables[1], 'Large', 1);
    await setStatus(chef, o2._id, 'preparing');
    await settleInventory();
    expect((await stockOf(cheese)).quantity).toBe(0);
    expect(await Notification.countDocuments({ type: 'low_stock', 'payload.name': 'Mozzarella' })).toBe(1);
  });

  it('batches are used earliest-expiry first, and the expiry report lists what is about to go off', async () => {
    const soon = new Date(Date.now() + 2 * 86400_000).toISOString();
    const later = new Date(Date.now() + 40 * 86400_000).toISOString();
    const yoghurt = await ingredient('Yoghurt', 'kg', { purchasePrice: 8000 });
    await receive(yoghurt, 1, { expiryDate: later });
    await receive(yoghurt, 1, { expiryDate: soon });
    await post(manager, '/api/inventory/wastage', { branch: branchId(), ingredient: String(yoghurt._id), quantity: 0.5, reason: 'Dropped' });
    const inv = await Inventory.findOne({ ingredient: yoghurt._id }).lean();
    expect(inv.quantity).toBe(1500);
    expect(inv.batches.find((b) => b.expiryDate.toISOString() === soon).quantity).toBe(500); // the soon-to-expire batch was drawn first
    const rep = (await get(manager, `/api/inventory/reports/expiry?branch=${branchId()}&days=7`)).body.data;
    expect(rep.items).toHaveLength(1);
    expect(rep.items[0]).toMatchObject({ quantity: 0.5, expired: false });
  });

  it('adjustments and wastage need a reason, cannot exceed what is on hand, and the kitchen may log wastage', async () => {
    expect((await post(manager, '/api/inventory/adjust', { branch: branchId(), ingredient: String(base._id), newQuantity: 30 })).status).toBe(400);
    expect((await post(manager, '/api/inventory/adjust', { branch: branchId(), ingredient: String(base._id), newQuantity: 30, reason: 'Recount' })).body.data.quantity).toBe(30);
    expect((await post(chef, '/api/inventory/wastage', { branch: branchId(), ingredient: String(base._id), quantity: 31, reason: 'Burnt' })).status).toBe(409);
    expect((await post(chef, '/api/inventory/wastage', { branch: branchId(), ingredient: String(base._id), quantity: 2, reason: 'Burnt' })).body.data.quantity).toBe(28);
    expect((await post(chef, '/api/inventory/adjust', { branch: branchId(), ingredient: String(base._id), newQuantity: 1, reason: 'sneaky' })).status).toBe(403);
    const types = (await get(manager, `/api/inventory/movements?branch=${branchId()}&ingredient=${base._id}`)).body.data.map((m) => m.type);
    expect(types).toEqual(expect.arrayContaining(['purchase', 'adjustment', 'wastage']));
  });

  it('the consumption report prices what was used and wasted', async () => {
    const o = await orderPizzas(waiter, tables[0], 'Large', 2);
    await setStatus(chef, o._id, 'preparing');
    await settleInventory();
    await post(manager, '/api/inventory/wastage', { branch: branchId(), ingredient: String(base._id), quantity: 1, reason: 'Dropped' });
    const rep = (await get(manager, `/api/inventory/reports/consumption?branch=${branchId()}`)).body.data;
    const c = rep.items.find((i) => i.ingredient.name === 'Mozzarella');
    expect(c).toMatchObject({ consumed: 0.4, purchased: 10, consumedCost: 16000 }); // 0.4 kg x Rs 400
    expect(rep.items.find((i) => i.ingredient.name === 'Pizza base')).toMatchObject({ consumed: 2, wasted: 1, wastedCost: 2500 });
    expect(rep.totals.consumedCost).toBe(16000 + 5000 + 1500);
  });

  it('recipes reject unknown sizes and ingredients', async () => {
    const bad = await put(manager, `/api/inventory/recipes/${await mid('Margherita Pizza')}`, { lines: [{ ingredient: String(cheese._id), quantity: 1, size: 'Gigantic' }] });
    expect(bad.status).toBe(400);
    const missing = await put(manager, `/api/inventory/recipes/${await mid('Margherita Pizza')}`, { lines: [{ ingredient: String(new (await import('mongoose')).default.Types.ObjectId()), quantity: 1 }] });
    expect(missing.status).toBe(400);
    const list = (await get(manager, '/api/inventory/recipes')).body.data;
    expect(list.find((x) => x.menuItem.name === 'Margherita Pizza').recipe.lines).toHaveLength(4);
    expect(list.find((x) => x.menuItem.name === 'Cold Coffee').recipe).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
const patch = (actor, url, body) => request(app).patch(url).set(as(actor)).send(body);
const del = (actor, url) => request(app).delete(url).set(as(actor));
const uid = async (email) => String((await User.findOne({ email }).lean())._id);
const ymd = (offset = 0) => new Date(Date.now() + offset * 86400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
const lastMonth = () => { const d = new Date(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 7); };

describe('employees: attendance', () => {
  it('staff check in and out once a day; the manager sees the roster; cashiers cannot see it', async () => {
    const ci = await post(waiter, '/api/employees/me/check-in');
    expect(ci.status).toBe(201);
    expect(ci.body.data.status).toBe('present');
    expect((await post(waiter, '/api/employees/me/check-in')).status).toBe(409);
    expect((await post(cashier, '/api/employees/me/check-out')).status).toBe(409); // never checked in
    const co = await post(waiter, '/api/employees/me/check-out');
    expect(co.status).toBe(200);
    expect(co.body.data.workedMin).toBeGreaterThanOrEqual(0);
    expect((await post(waiter, '/api/employees/me/check-out')).status).toBe(409);
    const list = (await get(manager, `/api/employees?branch=${branchId()}`)).body.data;
    const row = list.rows.find((r) => r.user.email === 'waiter@spicegarden.local');
    expect(row.today.status).toBe('present');
    expect(row.profile.employeeCode).toMatch(/^EMP-\d{3}$/);
    expect((await get(cashier, '/api/employees')).status).toBe(403);
    expect((await get(waiter, '/api/employees/me/attendance')).body.data.today.status).toBe('present');
  });

  it('a manager can correct a day (not a future one); times must be in order', async () => {
    const w = await uid('waiter@spicegarden.local');
    const y = ymd(-1);
    const r = await post(manager, '/api/employees/attendance', { userId: w, date: y, status: 'present', checkIn: '09:00', checkOut: '17:30', note: 'Forgot to clock' });
    expect(r.body.data).toMatchObject({ status: 'present', workedMin: 510, source: 'manager' });
    expect((await post(manager, '/api/employees/attendance', { userId: w, date: y, status: 'absent' })).body.data.checkIn).toBeFalsy(); // the day is rewritten, not duplicated
    expect(await Attendance.countDocuments({ date: y })).toBe(1);
    expect((await post(manager, '/api/employees/attendance', { userId: w, date: ymd(2), status: 'present' })).status).toBe(400);
    expect((await post(manager, '/api/employees/attendance', { userId: w, date: y, status: 'present', checkIn: '18:00', checkOut: '09:00' })).status).toBe(400);
    expect((await post(waiter, '/api/employees/attendance', { userId: w, date: y, status: 'present' })).status).toBe(403);
    const range = (await get(manager, `/api/employees/attendance?branch=${branchId()}&from=${ymd(-3)}&to=${ymd(0)}&userId=${w}`)).body.data;
    expect(range).toHaveLength(1);
    expect(range[0].employee.name).toBe('Wasim Waiter');
  });
});

describe('employees: shifts and leave', () => {
  it('shifts cannot overlap for one person and must end after they start', async () => {
    const w = await uid('waiter@spicegarden.local');
    const d = ymd(1);
    const a = await post(manager, '/api/employees/shifts', { userId: w, date: d, startTime: '09:00', endTime: '15:00' });
    expect(a.status).toBe(201);
    expect((await post(manager, '/api/employees/shifts', { userId: w, date: d, startTime: '14:00', endTime: '18:00' })).status).toBe(409);
    expect((await post(manager, '/api/employees/shifts', { userId: w, date: d, startTime: '15:00', endTime: '20:00' })).status).toBe(201); // back to back is fine
    expect((await post(manager, '/api/employees/shifts', { userId: w, date: d, startTime: '20:00', endTime: '06:00' })).status).toBe(400);
    expect((await post(manager, '/api/employees/shifts', { userId: w, date: d, startTime: '9am', endTime: '10am' })).status).toBe(400);
    const list = (await get(manager, `/api/employees/shifts?branch=${branchId()}&from=${d}&to=${d}`)).body.data;
    expect(list.map((x) => x.startTime)).toEqual(['09:00', '15:00']);
    expect((await get(waiter, `/api/employees/me/shifts?from=${d}&to=${d}`)).body.data).toHaveLength(2);
    expect((await del(manager, `/api/employees/shifts/${a.body.data._id}`)).body.data.deleted).toBe(true);
    expect((await del(waiter, `/api/employees/shifts/${a.body.data._id}`)).status).toBe(403);
  });

  it('leave: request, no overlaps, nobody approves their own, approval fills the attendance sheet, decided once', async () => {
    const w = await uid('waiter@spicegarden.local');
    const req = await post(waiter, '/api/employees/me/leaves', { from: ymd(2), to: ymd(4), reason: 'Family wedding' });
    expect(req.status).toBe(201);
    expect(req.body.data).toMatchObject({ days: 3, status: 'pending' });
    expect((await post(waiter, '/api/employees/me/leaves', { from: ymd(3), to: ymd(5), reason: 'Overlap' })).status).toBe(409);
    expect((await post(waiter, '/api/employees/me/leaves', { from: ymd(-2), to: ymd(-1), reason: 'Past' })).status).toBe(400);
    expect((await post(waiter, '/api/employees/me/leaves', { from: ymd(9), to: ymd(8), reason: 'Backwards' })).status).toBe(400);
    const leaveId = req.body.data._id;
    expect((await post(waiter, '/api/employees/leaves/decide', { userId: w, leaveId, status: 'approved' })).status).toBe(403);
    expect((await get(manager, `/api/employees/leaves?branch=${branchId()}&status=pending`)).body.data).toHaveLength(1);
    expect((await post(manager, '/api/employees/leaves/decide', { userId: w, leaveId, status: 'approved' })).body.data.status).toBe('approved');
    expect(await Attendance.countDocuments({ status: 'leave', employee: (await Employee.findOne({ user: w }))._id })).toBe(3);
    expect((await post(manager, '/api/employees/leaves/decide', { userId: w, leaveId, status: 'rejected' })).status).toBe(409);
    // a manager cannot approve their own leave; the owner can
    const m = await uid('manager@spicegarden.local');
    const mine = (await post(manager, '/api/employees/me/leaves', { from: ymd(10), to: ymd(10), reason: 'Dentist' })).body.data;
    expect((await post(manager, '/api/employees/leaves/decide', { userId: m, leaveId: mine._id, status: 'approved' })).status).toBe(403);
    expect((await post(owner, '/api/employees/leaves/decide', { userId: m, leaveId: mine._id, status: 'approved' })).status).toBe(200);
    // checking in on a day of approved leave is refused
    await Attendance.updateOne({ employee: (await Employee.findOne({ user: w }))._id, date: ymd(2) }, { date: ymd(0) });
    expect((await post(waiter, '/api/employees/me/check-in')).status).toBe(409);
  });
});

describe('employees: payroll, performance and tables', () => {
  it('staff who never had an employee record still appear in payroll and leave lists', async () => {
    await Employee.deleteMany({}); // simulates accounts created before the employee module existed
    const month = new Date().toISOString().slice(0, 7);
    const rows = (await get(manager, `/api/employees/payroll?branch=${branchId()}&month=${month}`)).body.data.rows;
    expect(rows.length).toBeGreaterThanOrEqual(4);
    expect(rows.some((r) => r.user.role === 'waiter')).toBe(true);
    expect(await Employee.countDocuments({ branch: ctx.branch._id })).toBe(rows.length);
  });

  it('payroll deducts absences, records one payment per month and books it as an expense', async () => {
    const w = await uid('waiter@spicegarden.local');
    const month = lastMonth();
    expect((await patch(manager, `/api/employees/${w}`, { salary: 3_000_000, designation: 'Senior waiter' })).body.data.profile).toMatchObject({ salary: 3_000_000, designation: 'Senior waiter' });
    expect((await patch(waiter, `/api/employees/${w}`, { salary: 9_000_000 })).status).toBe(403);
    for (const [d, status] of [['03', 'absent'], ['04', 'absent'], ['05', 'half_day'], ['06', 'present']]) await post(manager, '/api/employees/attendance', { userId: w, date: `${month}-${d}`, status });
    const total = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();
    const prev = (await get(manager, `/api/employees/payroll?branch=${branchId()}&month=${month}`)).body.data;
    const row = prev.rows.find((r) => r.user._id === w);
    expect(row).toMatchObject({ absent: 2, halfDays: 1, present: 1, daysInMonth: total, paid: null });
    expect(row.payable).toBe(Math.round((3_000_000 * (total - 2.5)) / total));
    expect((await post(manager, '/api/employees/payroll/pay', { userId: w, month, amount: row.payable, note: 'Bank transfer' })).status).toBe(201);
    expect((await post(manager, '/api/employees/payroll/pay', { userId: w, month, amount: row.payable })).status).toBe(409);
    expect((await post(manager, '/api/employees/payroll/pay', { userId: w, month: '2099-01', amount: 100 })).status).toBe(400);
    const exp = await Expense.findOne({ category: 'salary' });
    expect(exp).toMatchObject({ amount: row.payable, title: `Salary ${month} - Wasim Waiter` });
    expect((await get(manager, `/api/employees/payroll?branch=${branchId()}&month=${month}`)).body.data.rows.find((r) => r.user._id === w).paid.amount).toBe(row.payable);
    expect((await get(cashier, `/api/employees/payroll?month=${month}`)).status).toBe(403);
  });

  it('performance counts what each person did in the period', async () => {
    const o = (await staffOrder(waiter, { type: 'dine_in', tableId: String(tables[0]._id), items: [{ menuItem: await mid('Cold Coffee'), quantity: 1 }] })).body.data;
    for (const [who, status] of [[chef, 'preparing'], [chef, 'ready'], [waiter, 'served']]) await setStatus(who, o._id, status);
    await post(cashier, '/api/payments', { orderIds: [o._id], method: 'cash' }).set('Idempotency-Key', idem());
    const perf = (await get(manager, `/api/employees/performance?branch=${branchId()}&from=${ymd(-1)}&to=${ymd(0)}`)).body.data;
    const w = perf.find((p) => p.user.name === 'Wasim Waiter');
    expect(w).toMatchObject({ ordersTaken: 1, ordersServed: 1 });
    expect(w.avgServeMin).toBeGreaterThanOrEqual(0);
    expect(perf.find((p) => p.user.name === 'Chitra Cashier')).toMatchObject({ paymentsTaken: 1, ordersTaken: 0 });
    expect(perf.find((p) => p.user.name === 'Chef Karan').ordersServed).toBe(0);
  });

  it('assigned tables follow the floor plan rules, only to waiters of the same branch', async () => {
    const w = await uid('waiter@spicegarden.local');
    const ids = (ts) => ts.map((t) => String(t._id));
    expect((await put(manager, `/api/employees/${w}/tables`, { tables: ids(tables.slice(0, 2)) })).body.data.map((t) => t.number)).toEqual([1, 2]);
    expect(String((await Table.findById(tables[0]._id)).assignedWaiter)).toBe(w);
    expect((await put(manager, `/api/employees/${w}/tables`, { tables: ids([tables[1]]) })).body.data.map((t) => t.number)).toEqual([2]);
    expect((await Table.findById(tables[0]._id)).assignedWaiter).toBeFalsy();
    const detail = (await get(manager, `/api/employees/${w}`)).body.data;
    expect(detail.tables.map((t) => t.number)).toEqual([2]);
    expect(Array.isArray(detail.activity)).toBe(true);
    const c = await uid('cashier@spicegarden.local');
    expect((await put(manager, `/api/employees/${c}/tables`, { tables: ids([tables[3]]) })).status).toBe(400); // only waiters get tables
    const elsewhere = await Branch.create({ restaurant: ctx.restaurant._id, name: 'Other branch', code: 'OTB' });
    const foreign = await Table.create({ restaurant: ctx.restaurant._id, branch: elsewhere._id, number: 1, capacity: 2, qrToken: 'tok-elsewhere-1' });
    expect((await put(manager, `/api/employees/${w}/tables`, { tables: [String(foreign._id)] })).status).toBe(400);
  });

  it('staff of another restaurant are invisible', async () => {
    const other = await Restaurant.create({ name: 'Elsewhere', slug: 'elsewhere' });
    const stranger = await User.create({ name: 'Stranger', email: 's@elsewhere.local', role: 'waiter', restaurant: other._id, passwordHash: await hashPassword('Password@123') });
    expect((await get(manager, `/api/employees/${stranger._id}`)).status).toBe(404);
    expect((await patch(owner, `/api/employees/${stranger._id}`, { salary: 1 })).status).toBe(404);
    expect((await post(owner, '/api/employees/attendance', { userId: String(stranger._id), date: ymd(0), status: 'present' })).status).toBe(404);
  });
});
