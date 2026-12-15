import http from 'node:http';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { app, seeded, loginAs, authed } from './helpers.js';
import { seedMenu } from '../src/seed/menu.seed.js';
import { initSockets } from '../src/sockets/index.js';
import { env } from '../src/config/env.js';
import { AuditLog, Branch, CashRegister, KitchenTicket, MenuItem, Notification, Order, Payment, Restaurant, ServiceRequest, Settings, Table, TableSession, User } from '../src/models/index.js';
import { hashPassword } from '../src/services/auth.service.js';

let ctx; let owner; let manager; let chef; let waiter; let cashier; let tables; let key = 0;
const as = (t) => authed(t.token);
const idem = () => `p6-key-${Date.now()}-${++key}`;
const G = (tok) => ({ 'X-Table-Session': tok });
const mid = async (name) => String((await MenuItem.findOne({ name }).lean())._id);
const item = async (name, quantity = 1, extra = {}) => ({ menuItem: await mid(name), quantity, ...extra });
const reload = (t) => Table.findById(t._id).lean();

async function staffOrder(actor, body, k = idem()) {
  return request(app).post('/api/orders/staff').set(as(actor)).set('Idempotency-Key', k).send(body);
}
async function dineIn(actor, table, names = [['Cold Coffee', 1]], extra = {}) {
  const items = [];
  for (const [n, q] of names) items.push(await item(n, q));
  const res = await staffOrder(actor, { type: 'dine_in', tableId: String(table._id), items, ...extra });
  expect(res.status).toBe(201);
  return res.body.data;
}
async function guestJoin(table) {
  const res = await request(app).post('/api/table-sessions/join').send({ token: table.qrToken });
  expect(res.status).toBe(200);
  return { token: res.body.data.sessionToken, session: res.body.data.session.id };
}
async function guestOrder(tok, names = [['Cold Coffee', 1]], choice = 'pay_at_counter') {
  const items = [];
  for (const [n, q] of names) items.push(await item(n, q));
  const res = await request(app).post('/api/public/orders').set(G(tok)).set('Idempotency-Key', idem()).send({ items, paymentChoice: choice });
  expect(res.status).toBe(201);
  return res.body.data;
}
/** chef cooks it, waiter serves it */
async function cookAndServe(orderId) {
  for (const [who, status] of [[chef, 'preparing'], [chef, 'ready'], [waiter, 'served']]) {
    const r = await request(app).patch(`/api/orders/${orderId}/status`).set(as(who)).send({ status });
    expect(r.status, `${status}: ${JSON.stringify(r.body)}`).toBe(200);
  }
}
const payCash = (actor, orderIds, extra = {}) => request(app).post('/api/payments').set(as(actor)).set('Idempotency-Key', idem()).send({ orderIds, method: 'cash', ...extra });
const floor = async (actor) => (await request(app).get('/api/tables/floor').set(as(actor))).body.data.tables;
const floorOf = async (actor, table) => (await floor(actor)).find((t) => String(t._id) === String(table._id));

beforeEach(async () => {
  env.PAYMENT_GATEWAY = 'mock';
  ctx = await seeded();
  await seedMenu(ctx.restaurant, ctx.branch, { tables: 6 });
  tables = await Table.find({ branch: ctx.branch._id }).sort({ number: 1 });
  [owner, manager, chef, waiter, cashier] = await Promise.all(['owner', 'manager', 'chef', 'waiter', 'cashier'].map((r) => loginAs(`${r}@spicegarden.local`)));
});

// ---------------------------------------------------------------------------------------------
describe('orders entered by staff (waiter and POS)', () => {
  it('a waiter takes an order for a table: session opens, kitchen gets it at once, the server prices it', async () => {
    const o = await dineIn(waiter, tables[0], [['Margherita Pizza', 2], ['Cold Coffee', 1]]);
    expect(o.status).toBe('confirmed');
    expect(o.source).toBe('waiter');
    expect(o.type).toBe('dine_in');
    expect(o.totals.subtotal).toBe(2 * 19900 + 14900); // Margherita defaults to Small at base price
    expect(o.totals.grandTotal).toBeGreaterThan(o.totals.subtotal); // GST added from settings, not hardcoded
    expect(o.items).toHaveLength(2);
    const waiterUser = await User.findOne({ email: 'waiter@spicegarden.local' });
    expect(String(o.assignedWaiter)).toBe(String(waiterUser._id));
    expect(await TableSession.countDocuments({ table: tables[0]._id, status: 'active' })).toBe(1);
    expect((await reload(tables[0])).status).toBe('preparing');
    const tickets = await KitchenTicket.find({ order: o._id });
    expect(tickets.map((t) => t.station).sort()).toEqual(['beverage', 'pizza']); // routed to the right stations
    expect(tickets.every((t) => t.tableNumber === tables[0].number)).toBe(true);
    const board = await request(app).get('/api/kitchen/board').set(as(chef));
    expect(board.body.data.tickets.length).toBe(tickets.length);
  });

  it('ignores any prices sent by the client', async () => {
    const res = await staffOrder(waiter, { type: 'dine_in', tableId: String(tables[0]._id), items: [await item('Cold Coffee')], unitPrice: 1, totals: { grandTotal: 1 }, subtotal: 1 });
    expect(res.status).toBe(201);
    expect(res.body.data.totals.subtotal).toBe(14900);
  });

  it('a repeated submit with the same key creates one order, not two', async () => {
    const k = idem();
    const body = { type: 'dine_in', tableId: String(tables[0]._id), items: [await item('Cold Coffee')] };
    const a = await staffOrder(waiter, body, k);
    const b = await staffOrder(waiter, body, k);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.replay).toBe(true);
    expect(b.body.data._id).toBe(a.body.data._id);
    expect(await Order.countDocuments()).toBe(1);
    expect(await KitchenTicket.countDocuments()).toBe(1);
  });

  it('an Idempotency-Key is mandatory', async () => {
    const res = await request(app).post('/api/orders/staff').set(as(waiter)).send({ type: 'dine_in', tableId: String(tables[0]._id), items: [await item('Cold Coffee')] });
    expect(res.status).toBe(400);
  });

  it('extra orders for the same table join the same dining session', async () => {
    const a = await dineIn(waiter, tables[0]);
    const b = await dineIn(waiter, tables[0], [['Fresh Lime Soda', 2]]);
    expect(String(a.tableSession)).toBe(String(b.tableSession));
    expect(await TableSession.countDocuments({ table: tables[0]._id })).toBe(1);
  });

  it('staff and guests at one table share the session: a guest order joins the waiter-opened session', async () => {
    const a = await dineIn(waiter, tables[0]);
    const g = await guestJoin(tables[0]);
    expect(g.session).toBe(String(a.tableSession));
  });

  it('takeaway and counter orders need no table and reach the kitchen as such', async () => {
    for (const type of ['takeaway', 'counter']) {
      const res = await staffOrder(cashier, { type, items: [await item('Cold Coffee')], customerName: 'Ravi' });
      expect(res.status).toBe(201);
      expect(res.body.data.type).toBe(type);
      expect(res.body.data.table).toBeUndefined();
      expect(res.body.data.source).toBe('pos');
      expect(res.body.data.status).toBe('confirmed');
    }
    const board = (await request(app).get('/api/kitchen/board').set(as(chef))).body.data.tickets;
    expect(board.map((t) => t.orderType).sort()).toEqual(['counter', 'takeaway']);
    expect(board.every((t) => t.tableNumber == null)).toBe(true);
  });

  it('delivery needs a name, phone and address', async () => {
    const base = { type: 'delivery', items: [await item('Cold Coffee')] };
    expect((await staffOrder(cashier, base)).status).toBe(400);
    expect((await staffOrder(cashier, { ...base, customerName: 'Ravi', customerPhone: '9876543210' })).status).toBe(400);
    const ok = await staffOrder(cashier, { ...base, customerName: 'Ravi', customerPhone: '9876543210', deliveryAddress: '12 MG Road, Bengaluru' });
    expect(ok.status).toBe(201);
    expect(ok.body.data.deliveryAddress).toBe('12 MG Road, Bengaluru');
  });

  it('a dine-in order needs a table; an unavailable table, a missing one and another restaurant\'s are refused', async () => {
    expect((await staffOrder(waiter, { type: 'dine_in', items: [await item('Cold Coffee')] })).status).toBe(400);
    await Table.updateOne({ _id: tables[1]._id }, { status: 'unavailable', unavailableReason: 'cleaning' });
    expect((await staffOrder(waiter, { type: 'dine_in', tableId: String(tables[1]._id), items: [await item('Cold Coffee')] })).status).toBe(409);
    expect((await staffOrder(waiter, { type: 'dine_in', tableId: '64b000000000000000000000', items: [await item('Cold Coffee')] })).status).toBe(404);
    const other = await Restaurant.create({ name: 'Other', slug: 'other6' });
    const ob = await Branch.create({ restaurant: other._id, name: 'B', code: 'B6' });
    const foreign = await Table.create({ restaurant: other._id, branch: ob._id, number: 1, qrToken: 'x'.repeat(22) });
    expect((await staffOrder(waiter, { type: 'dine_in', tableId: String(foreign._id), items: [await item('Cold Coffee')] })).status).toBe(404);
    expect(await Order.countDocuments()).toBe(0);
  });

  it('refuses items that are out of stock or not on the menu', async () => {
    await MenuItem.updateOne({ name: 'Cold Coffee' }, { isAvailable: false });
    const res = await staffOrder(waiter, { type: 'counter', items: [await item('Cold Coffee')] });
    expect(res.status).toBe(409);
    expect((await staffOrder(waiter, { type: 'counter', items: [{ menuItem: '64b000000000000000000000', quantity: 1 }] })).status).toBe(400);
    expect(await Order.countDocuments()).toBe(0);
  });

  it('only staff who may create orders can; the kitchen and the public cannot', async () => {
    const body = { type: 'counter', items: [await item('Cold Coffee')] };
    expect((await staffOrder(chef, body)).status).toBe(403);
    const anon = await request(app).post('/api/orders/staff').set('Idempotency-Key', idem()).send(body);
    expect(anon.status).toBe(401);
  });

  it('a counter order is paid, served and completed by the cashier alone', async () => {
    const res = await staffOrder(cashier, { type: 'takeaway', items: [await item('Cold Coffee')] });
    const id = res.body.data._id;
    expect((await request(app).patch(`/api/orders/${id}/status`).set(as(cashier)).send({ status: 'completed' })).status).toBe(409); // unpaid
    expect((await payCash(cashier, [id])).status).toBe(201);
    for (const [who, status] of [[chef, 'preparing'], [chef, 'ready'], [cashier, 'served'], [cashier, 'completed']]) {
      const r = await request(app).patch(`/api/orders/${id}/status`).set(as(who)).send({ status });
      expect(r.status, `${status}: ${JSON.stringify(r.body)}`).toBe(200);
    }
    expect((await Order.findById(id)).status).toBe('completed');
  });
});

// ---------------------------------------------------------------------------------------------
describe('discounts at the counter', () => {
  const body = async (discount, extra = {}) => ({ type: 'counter', items: [await item('Cold Coffee', 2)], discount, ...extra });

  it('a cashier without the discount permission cannot give one', async () => {
    const res = await staffOrder(cashier, await body({ type: 'percent', value: 10, reason: 'regular' }));
    expect(res.status).toBe(403);
    expect(await Order.countDocuments()).toBe(0);
  });

  it('a manager gives a percentage discount; GST is charged on the reduced amount; it is recorded and audited', async () => {
    const plain = (await staffOrder(manager, { type: 'counter', items: [await item('Cold Coffee', 2)] })).body.data;
    const res = await staffOrder(manager, await body({ type: 'percent', value: 10, reason: 'Loyal guest' }));
    expect(res.status).toBe(201);
    const t = res.body.data.totals;
    expect(t.subtotal).toBe(29800);
    expect(t.discount).toBe(2980);
    expect(t.grandTotal).toBeLessThan(plain.totals.grandTotal);
    expect(t.taxTotal).toBeLessThan(plain.totals.taxTotal);
    expect(res.body.data.manualDiscount).toMatchObject({ type: 'percent', value: 10, amount: 2980, reason: 'Loyal guest' });
    await new Promise((r) => setTimeout(r, 100));
    const log = await AuditLog.findOne({ action: 'order.staff.create', entityId: res.body.data._id });
    expect(log.meta.discount).toBe(2980);
  });

  it('a flat amount works; more than the bill, no reason, or a coupon as well are refused', async () => {
    expect((await staffOrder(manager, await body({ type: 'amount', value: 5000, reason: 'Service delay' }))).body.data.totals.discount).toBe(5000);
    expect((await staffOrder(manager, await body({ type: 'amount', value: 99999, reason: 'oops' }))).status).toBe(400);
    expect((await staffOrder(manager, await body({ type: 'amount', value: 500, reason: '' }))).status).toBe(400);
    expect((await staffOrder(manager, await body({ type: 'percent', value: 101, reason: 'x' }))).status).toBe(400);
    expect((await staffOrder(manager, await body({ type: 'amount', value: 500, reason: 'x' }, { couponCode: 'WELCOME' }))).status).toBe(400);
  });

  it('the restaurant can cap discounts', async () => {
    await Settings.updateOne({ restaurant: ctx.restaurant._id }, { 'pos.maxDiscountPercent': 15 });
    expect((await staffOrder(manager, await body({ type: 'percent', value: 20, reason: 'big' }))).status).toBe(400);
    expect((await staffOrder(manager, await body({ type: 'percent', value: 15, reason: 'ok' }))).status).toBe(201);
  });
});

// ---------------------------------------------------------------------------------------------
describe('floor plan and table status', () => {
  it('shows every table with its colour, session, bill and who serves it', async () => {
    const o = await dineIn(waiter, tables[0], [['Cold Coffee', 2]]);
    const f = await floor(waiter);
    expect(f).toHaveLength(6);
    const t = f.find((x) => x.number === tables[0].number);
    expect(t.status).toBe('preparing');
    expect(t.session).toMatchObject({ orders: 1, total: o.totals.grandTotal, paid: 0, due: o.totals.grandTotal, cooking: 1, ready: 0 });
    expect(t.session.waiter.name).toBe('Wasim Waiter');
    expect(f.find((x) => x.number === tables[1].number)).toMatchObject({ status: 'available', session: null });
    expect(f[0].qrToken).toBeUndefined();
  });

  it('the colour follows the meal: preparing -> (served) occupied -> bill requested', async () => {
    const o = await dineIn(waiter, tables[0]);
    expect((await floorOf(waiter, tables[0])).status).toBe('preparing');
    await cookAndServe(o._id);
    expect((await floorOf(waiter, tables[0])).status).toBe('occupied');
    expect((await request(app).post(`/api/tables/${tables[0]._id}/request-bill`).set(as(waiter))).status).toBe(201);
    expect((await floorOf(waiter, tables[0])).status).toBe('bill_requested');
    expect((await floorOf(waiter, tables[0])).session.billRequestedAt).toBeTruthy();
  });

  it('a guest asking for the bill turns the table purple and lists the request', async () => {
    const g = await guestJoin(tables[0]);
    await guestOrder(g.token);
    const r = await request(app).post('/api/public/requests').set(G(g.token)).send({ type: 'bill' });
    expect(r.status).toBe(201);
    const t = await floorOf(cashier, tables[0]);
    expect(t.status).toBe('bill_requested');
    expect(t.requests.map((x) => x.kind)).toEqual(['bill']);
  });

  it('a guest who has only scanned the code (nothing ordered yet) can still ask for the bill and the table turns purple', async () => {
    const g = await guestJoin(tables[2]);
    expect((await floorOf(cashier, tables[2])).status).toBe('available'); // a bare scan does not occupy the table
    expect((await request(app).post('/api/public/requests').set(G(g.token)).send({ type: 'bill' })).status).toBe(201);
    expect((await floorOf(cashier, tables[2])).status).toBe('bill_requested');
  });

  it('asking for the bill needs a live dining session', async () => {
    expect((await request(app).post(`/api/tables/${tables[2]._id}/request-bill`).set(as(waiter))).status).toBe(409);
  });

  it('table detail lists the orders; another restaurant gets nothing', async () => {
    await dineIn(waiter, tables[0]);
    const d = await request(app).get(`/api/tables/${tables[0]._id}/detail`).set(as(waiter));
    expect(d.body.data.orders).toHaveLength(1);
    expect(d.body.data.session).toBeTruthy();
    const other = await Restaurant.create({ name: 'Other', slug: 'other6b' });
    await Branch.create({ restaurant: other._id, name: 'B', code: 'B6B' });
    await User.create({ name: 'O', email: 'o6@other.local', role: 'owner', restaurant: other._id, passwordHash: await hashPassword('Password@123') });
    const o6 = await loginAs('o6@other.local');
    expect((await request(app).get(`/api/tables/${tables[0]._id}/detail`).set(as(o6))).status).toBe(404);
    expect((await request(app).post(`/api/tables/${tables[0]._id}/close-session`).set(as(o6)).send({})).status).toBe(404);
  });

  it('the kitchen cannot see the floor operations', async () => {
    expect((await request(app).get('/api/tables/floor').set(as(chef))).status).toBe(403);
    expect((await request(app).post('/api/tables/transfer').set(as(chef)).send({ from: String(tables[0]._id), to: String(tables[1]._id) })).status).toBe(403);
  });
});

// ---------------------------------------------------------------------------------------------
describe('closing a dining session', () => {
  it('is refused while food is unserved, then while money is owed, and succeeds after final settlement', async () => {
    const o = await dineIn(waiter, tables[0]);
    let r = await request(app).post(`/api/tables/${tables[0]._id}/close-session`).set(as(waiter)).send({});
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('ORDERS_PENDING');
    await cookAndServe(o._id);
    r = await request(app).post(`/api/tables/${tables[0]._id}/close-session`).set(as(waiter)).send({});
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('UNPAID');
    expect((await payCash(cashier, [o._id])).status).toBe(201);
    r = await request(app).post(`/api/tables/${tables[0]._id}/close-session`).set(as(waiter)).send({ note: 'guests left happy' });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ closed: true, orders: 1, needsCleaning: true });
    expect((await Order.findById(o._id)).status).toBe('completed');
    const t = await reload(tables[0]);
    expect(t).toMatchObject({ status: 'unavailable', unavailableReason: 'cleaning' });
    expect((await TableSession.findOne({ table: tables[0]._id })).status).toBe('closed');
  });

  it('guests at a closed table can no longer order from their phones', async () => {
    const g = await guestJoin(tables[0]);
    const order = await guestOrder(g.token);
    await cookAndServe(order._id);
    await payCash(cashier, [order._id]);
    expect((await request(app).post(`/api/tables/${tables[0]._id}/close-session`).set(as(waiter)).send({})).status).toBe(200);
    const res = await request(app).get('/api/public/context').set(G(g.token));
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('SESSION_EXPIRED');
    // scanning again starts a brand new session... but the table is grey until cleaned, so staff must free it first
    expect((await request(app).post(`/api/tables/${tables[0]._id}/cleaning`).set(as(waiter)).send({ needed: false })).status).toBe(200);
    expect((await reload(tables[0])).status).toBe('available');
  });

  it('a table where nobody ordered goes straight back to available', async () => {
    await guestJoin(tables[0]);
    const r = await request(app).post(`/api/tables/${tables[0]._id}/close-session`).set(as(waiter)).send({});
    expect(r.status).toBe(200);
    expect(r.body.data.needsCleaning).toBe(false);
    expect((await reload(tables[0])).status).toBe('available');
  });

  it('cancelled orders do not block closing; open requests are completed', async () => {
    const g = await guestJoin(tables[0]);
    const o = await guestOrder(g.token);
    await request(app).post('/api/public/requests').set(G(g.token)).send({ type: 'water' });
    await request(app).patch(`/api/orders/${o._id}/status`).set(as(manager)).send({ status: 'cancelled', reason: 'guest changed mind' });
    expect((await request(app).post(`/api/tables/${tables[0]._id}/close-session`).set(as(manager)).send({})).status).toBe(200);
    expect(await ServiceRequest.countDocuments({ status: { $in: ['open', 'acknowledged'] } })).toBe(0);
  });

  it('a table with no session cannot be closed; closing twice is refused', async () => {
    expect((await request(app).post(`/api/tables/${tables[3]._id}/close-session`).set(as(waiter)).send({})).status).toBe(409);
    await guestJoin(tables[0]);
    expect((await request(app).post(`/api/tables/${tables[0]._id}/close-session`).set(as(waiter)).send({})).status).toBe(200);
    expect((await request(app).post(`/api/tables/${tables[0]._id}/close-session`).set(as(waiter)).send({})).status).toBe(409);
  });

  it('is written to the audit log', async () => {
    await guestJoin(tables[0]);
    await request(app).post(`/api/tables/${tables[0]._id}/close-session`).set(as(manager)).send({});
    await new Promise((r) => setTimeout(r, 100));
    expect(await AuditLog.countDocuments({ action: 'table.session.close' })).toBe(1);
  });
});

// ---------------------------------------------------------------------------------------------
describe('table transfer', () => {
  it('moves the party, the orders and the kitchen tickets; the guest keeps ordering from the same phone', async () => {
    const g = await guestJoin(tables[0]);
    const o = await guestOrder(g.token);
    const r = await request(app).post('/api/tables/transfer').set(as(waiter)).send({ from: String(tables[0]._id), to: String(tables[1]._id) });
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ from: tables[0].number, to: tables[1].number });

    expect((await Order.findById(o._id)).table.toString()).toBe(String(tables[1]._id));
    expect((await KitchenTicket.findOne({ order: o._id })).tableNumber).toBe(tables[1].number);
    expect((await TableSession.findById(g.session)).table.toString()).toBe(String(tables[1]._id));
    expect(await reload(tables[1])).toMatchObject({ status: 'preparing' });
    expect(await reload(tables[0])).toMatchObject({ status: 'unavailable', unavailableReason: 'cleaning' });

    const ctxRes = await request(app).get('/api/public/context').set(G(g.token));
    expect(ctxRes.status).toBe(200);
    expect(ctxRes.body.data.table.number).toBe(tables[1].number);
    const again = await guestOrder(g.token, [['Fresh Lime Soda', 1]]);
    expect(String((await Order.findById(again._id)).table)).toBe(String(tables[1]._id));
    expect((await KitchenTicket.findOne({ order: again._id })).tableNumber).toBe(tables[1].number);
  });

  it('the new table\'s QR joins the transferred session without logging the others out', async () => {
    const g = await guestJoin(tables[0]);
    await guestOrder(g.token);
    await request(app).post('/api/tables/transfer').set(as(waiter)).send({ from: String(tables[0]._id), to: String(tables[1]._id) });
    const second = await guestJoin(tables[1]);
    expect(second.session).toBe(g.session);
    expect((await request(app).get('/api/public/context').set(G(g.token))).status).toBe(200);
  });

  it('refuses an occupied, reserved, cleaning, merged or missing destination, and a source without a session', async () => {
    await dineIn(waiter, tables[0]);
    await dineIn(waiter, tables[1]);
    const go = (from, to) => request(app).post('/api/tables/transfer').set(as(waiter)).send({ from: String(from._id), to: String(to._id) });
    expect((await go(tables[0], tables[1])).status).toBe(409); // occupied
    await Table.updateOne({ _id: tables[2]._id }, { status: 'reserved' });
    expect((await go(tables[0], tables[2])).status).toBe(409);
    await Table.updateOne({ _id: tables[3]._id }, { status: 'unavailable', unavailableReason: 'cleaning' });
    expect((await go(tables[0], tables[3])).status).toBe(409);
    expect((await go(tables[4], tables[5])).status).toBe(409); // nobody sits at the source
    expect((await go(tables[0], tables[0])).status).toBe(400);
    expect((await request(app).post('/api/tables/transfer').set(as(waiter)).send({ from: String(tables[0]._id), to: '64b000000000000000000000' })).status).toBe(404);
    expect((await TableSession.findOne({ table: tables[0]._id, status: 'active' }))).toBeTruthy();
  });

  it('keeps the assigned waiter and moves open requests with the party', async () => {
    const g = await guestJoin(tables[0]);
    await guestOrder(g.token);
    await request(app).post('/api/public/requests').set(G(g.token)).send({ type: 'water' });
    await request(app).post(`/api/tables/${tables[0]._id}/assign`).set(as(waiter)).send({ waiter: String((await User.findOne({ email: 'waiter@spicegarden.local' }))._id) });
    await request(app).post('/api/tables/transfer').set(as(waiter)).send({ from: String(tables[0]._id), to: String(tables[1]._id) });
    const t = await floorOf(waiter, tables[1]);
    expect(t.assignedWaiter.name).toBe('Wasim Waiter');
    expect(t.requests.map((x) => x.kind)).toEqual(['water']);
    expect((await floorOf(waiter, tables[0])).requests).toHaveLength(0);
  });

  it('is audited', async () => {
    await dineIn(waiter, tables[0]);
    await request(app).post('/api/tables/transfer').set(as(waiter)).send({ from: String(tables[0]._id), to: String(tables[1]._id) });
    await new Promise((r) => setTimeout(r, 100));
    expect((await AuditLog.findOne({ action: 'table.transfer' })).meta).toMatchObject({ from: tables[0].number, to: tables[1].number });
  });
});

// ---------------------------------------------------------------------------------------------
describe('merging tables', () => {
  const merge = (actor, primary, others) => request(app).post('/api/tables/merge').set(as(actor)).send({ primary: String(primary._id), tables: others.map((t) => String(t._id)) });

  it('folds the other tables\' sessions and orders into the primary table; any QR of the group joins the one session', async () => {
    const a = await dineIn(waiter, tables[0]);
    const b = await dineIn(waiter, tables[1], [['Fresh Lime Soda', 2]]);
    const r = await merge(waiter, tables[0], [tables[1]]);
    expect(r.status).toBe(200);
    expect(r.body.data).toMatchObject({ primary: tables[0].number, merged: [tables[1].number], foldedSessions: 1 });

    const sessionId = String((await Order.findById(a._id)).tableSession);
    expect(String((await Order.findById(b._id)).tableSession)).toBe(sessionId);
    expect(String((await Order.findById(b._id)).table)).toBe(String(tables[0]._id));
    expect(await TableSession.countDocuments({ status: 'active' })).toBe(1);
    expect((await KitchenTicket.findOne({ order: b._id })).tableNumber).toBe(tables[0].number);

    const f = await floor(waiter);
    const primary = f.find((t) => t.number === tables[0].number);
    const second = f.find((t) => t.number === tables[1].number);
    expect(primary.mergedWith.map((x) => x.number)).toEqual([tables[1].number]);
    expect(primary.groupCapacity).toBe(tables[0].capacity + tables[1].capacity);
    expect(primary.session.orders).toBe(2);
    expect(second.mergedInto.number).toBe(tables[0].number);
    expect(second.status).toBe(primary.status);

    const viaSecond = await guestJoin(tables[1]);
    expect(viaSecond.session).toBe(sessionId);
    const placed = await guestOrder(viaSecond.token);
    expect(String((await Order.findById(placed._id)).table)).toBe(String(tables[0]._id));
  });

  it('merges free tables before anyone sits; a scan then opens one session on the primary', async () => {
    expect((await merge(waiter, tables[0], [tables[1], tables[2]])).status).toBe(200);
    const g = await guestJoin(tables[2]);
    const s = await TableSession.findById(g.session);
    expect(String(s.table)).toBe(String(tables[0]._id));
    expect(await TableSession.countDocuments()).toBe(1);
  });

  it('cannot merge a table that is already merged, unavailable, from another branch, or with itself', async () => {
    expect((await merge(waiter, tables[0], [tables[1]])).status).toBe(200);
    expect((await merge(waiter, tables[2], [tables[1]])).status).toBe(409); // already merged
    expect((await merge(waiter, tables[1], [tables[3]])).status).toBe(409); // secondary used as primary
    expect((await merge(waiter, tables[2], [tables[0]])).status).toBe(409); // primary of a group used as secondary
    await Table.updateOne({ _id: tables[4]._id }, { status: 'unavailable', unavailableReason: 'out_of_service' });
    expect((await merge(waiter, tables[3], [tables[4]])).status).toBe(409);
    expect((await merge(waiter, tables[3], [tables[3]])).status).toBe(400);
    const other = await Restaurant.create({ name: 'Other', slug: 'other6c' });
    const ob = await Branch.create({ restaurant: other._id, name: 'B', code: 'B6C' });
    const foreign = await Table.create({ restaurant: other._id, branch: ob._id, number: 1, qrToken: 'y'.repeat(22) });
    expect((await merge(waiter, tables[3], [foreign])).status).toBe(404);
  });

  it('unmerging releases the tables; transferring a merged table is refused', async () => {
    await merge(waiter, tables[0], [tables[1]]);
    await dineIn(waiter, tables[0]);
    const tr = await request(app).post('/api/tables/transfer').set(as(waiter)).send({ from: String(tables[0]._id), to: String(tables[2]._id) });
    expect(tr.status).toBe(409);
    const un = await request(app).post(`/api/tables/${tables[1]._id}/unmerge`).set(as(waiter));
    expect(un.status).toBe(200);
    expect(un.body.data.released).toEqual([tables[1].number]);
    const t = await reload(tables[1]);
    expect(t.mergedInto).toBeUndefined();
    expect(t.status).toBe('available');
    expect((await request(app).post(`/api/tables/${tables[1]._id}/unmerge`).set(as(waiter))).status).toBe(409);
  });

  it('closing the group\'s session releases every table (grey for cleaning once food was served)', async () => {
    const o = await dineIn(waiter, tables[0]);
    await merge(waiter, tables[0], [tables[1]]);
    await cookAndServe(o._id);
    await payCash(cashier, [o._id]);
    const r = await request(app).post(`/api/tables/${tables[1]._id}/close-session`).set(as(waiter)).send({}); // closing via a secondary table works too
    expect(r.status).toBe(200);
    for (const t of [tables[0], tables[1]]) expect(await reload(t)).toMatchObject({ status: 'unavailable', unavailableReason: 'cleaning' });
    expect((await reload(tables[1])).mergedInto).toBeUndefined();
  });

  it('a revoked secondary QR no longer joins; regenerating the QR logs out guests of the merged session', async () => {
    await merge(waiter, tables[0], [tables[1]]);
    const g = await guestJoin(tables[1]);
    await request(app).post(`/api/tables/${tables[1]._id}/qr/regenerate`).set(as(manager));
    expect((await request(app).get('/api/public/context').set(G(g.token))).status).toBe(401);
    const fresh = await Table.findById(tables[1]._id);
    const again = await request(app).post('/api/table-sessions/join').send({ token: fresh.qrToken });
    expect(again.status).toBe(200);
    expect(again.body.data.session.id).toBe(g.session);
    await request(app).post(`/api/tables/${tables[1]._id}/qr/revoke`).set(as(manager));
    expect((await request(app).post('/api/table-sessions/join').send({ token: fresh.qrToken })).status).toBe(404);
  });
});

// ---------------------------------------------------------------------------------------------
describe('assigned tables and cleaning', () => {
  it('a waiter claims a free table for themself but cannot give it to someone else or take another waiter\'s', async () => {
    const me = await User.findOne({ email: 'waiter@spicegarden.local' });
    const claim = await request(app).post(`/api/tables/${tables[0]._id}/assign`).set(as(waiter)).send({ waiter: String(me._id) });
    expect(claim.status).toBe(200);
    expect(String((await reload(tables[0])).assignedWaiter)).toBe(String(me._id));

    const w2 = await User.create({ name: 'Second Waiter', email: 'w2@spicegarden.local', role: 'waiter', restaurant: ctx.restaurant._id, branches: [ctx.branch._id], passwordHash: await hashPassword('Password@123') });
    expect((await request(app).post(`/api/tables/${tables[1]._id}/assign`).set(as(waiter)).send({ waiter: String(w2._id) })).status).toBe(403);
    const w2login = await loginAs('w2@spicegarden.local');
    expect((await request(app).post(`/api/tables/${tables[0]._id}/assign`).set(as(w2login)).send({ waiter: String(w2._id) })).status).toBe(409);
    expect((await request(app).post(`/api/tables/${tables[0]._id}/assign`).set(as(w2login)).send({ waiter: null })).status).toBe(403);
    expect((await request(app).post(`/api/tables/${tables[0]._id}/assign`).set(as(waiter)).send({ waiter: null })).status).toBe(200);
  });

  it('a manager assigns any waiter of the branch; a cashier or kitchen user cannot, nor can anyone assign a non-waiter', async () => {
    const me = await User.findOne({ email: 'waiter@spicegarden.local' });
    expect((await request(app).post(`/api/tables/${tables[0]._id}/assign`).set(as(manager)).send({ waiter: String(me._id) })).status).toBe(200);
    const cashierUser = await User.findOne({ email: 'cashier@spicegarden.local' });
    expect((await request(app).post(`/api/tables/${tables[1]._id}/assign`).set(as(manager)).send({ waiter: String(cashierUser._id) })).status).toBe(400);
    expect((await request(app).post(`/api/tables/${tables[1]._id}/assign`).set(as(cashier)).send({ waiter: String(me._id) })).status).toBe(403);
    expect((await request(app).post(`/api/tables/${tables[1]._id}/assign`).set(as(chef)).send({ waiter: String(me._id) })).status).toBe(403);
  });

  it('assigning a waiter moves the live orders to them, so "food ready" reaches the right person', async () => {
    const o = await dineIn(manager, tables[0]);
    const me = await User.findOne({ email: 'waiter@spicegarden.local' });
    await request(app).post(`/api/tables/${tables[0]._id}/assign`).set(as(manager)).send({ waiter: String(me._id) });
    expect(String((await Order.findById(o._id)).assignedWaiter)).toBe(String(me._id));
    expect(String((await TableSession.findOne({ table: tables[0]._id })).waiter)).toBe(String(me._id));
  });

  it('cleaning: only a table without a live session can be marked; marking clean frees it', async () => {
    await dineIn(waiter, tables[0]);
    expect((await request(app).post(`/api/tables/${tables[0]._id}/cleaning`).set(as(waiter)).send({ needed: true })).status).toBe(409);
    const r = await request(app).post(`/api/tables/${tables[2]._id}/cleaning`).set(as(waiter)).send({ needed: true });
    expect(r.body.data.status).toBe('unavailable');
    expect((await reload(tables[2])).unavailableReason).toBe('cleaning');
    expect((await request(app).post(`/api/tables/${tables[2]._id}/cleaning`).set(as(waiter)).send({ needed: false })).status).toBe(200);
    expect((await reload(tables[2])).status).toBe('available');
    expect((await request(app).post(`/api/tables/${tables[2]._id}/cleaning`).set(as(waiter)).send({ needed: false })).status).toBe(409);
  });

  it('reserved: a free table can be held and released; an occupied one cannot', async () => {
    expect((await request(app).post(`/api/tables/${tables[2]._id}/reserve`).set(as(waiter)).send({ reserved: true })).body.data.status).toBe('reserved');
    expect((await floorOf(waiter, tables[2])).status).toBe('reserved');
    expect((await request(app).post(`/api/tables/${tables[2]._id}/reserve`).set(as(waiter)).send({ reserved: false })).body.data.status).toBe('available');
    await dineIn(waiter, tables[0]);
    expect((await request(app).post(`/api/tables/${tables[0]._id}/reserve`).set(as(waiter)).send({ reserved: true })).status).toBe(409);
    expect((await request(app).post(`/api/tables/${tables[1]._id}/reserve`).set(as(waiter)).send({ reserved: false })).status).toBe(409);
  });

  it('a reserved table can be seated: the first order turns it red/blue and opens the session', async () => {
    await request(app).post(`/api/tables/${tables[2]._id}/reserve`).set(as(waiter)).send({ reserved: true });
    await dineIn(waiter, tables[2]);
    expect((await reload(tables[2])).status).toBe('preparing');
  });
});

// ---------------------------------------------------------------------------------------------
describe('customer requests and notifications for the waiter', () => {
  it('a guest\'s button press creates one request; pressing again at once is refused; later it re-alerts', async () => {
    const g = await guestJoin(tables[0]);
    expect((await request(app).post('/api/public/requests').set(G(g.token)).send({ type: 'waiter' })).status).toBe(201);
    expect((await request(app).post('/api/public/requests').set(G(g.token)).send({ type: 'waiter' })).status).toBe(429);
    expect((await request(app).post('/api/public/requests').set(G(g.token)).send({ type: 'water' })).status).toBe(201); // a different kind is fine
    expect(await ServiceRequest.countDocuments()).toBe(2);
    await ServiceRequest.collection.updateMany({}, { $set: { updatedAt: new Date(Date.now() - 5 * 60_000) } });
    expect((await request(app).post('/api/public/requests').set(G(g.token)).send({ type: 'waiter' })).status).toBe(201);
    expect(await ServiceRequest.countDocuments()).toBe(2);
    expect((await ServiceRequest.findOne({ kind: 'waiter' })).reminders).toBe(1);
  });

  it('staff list the open requests, acknowledge ("on my way") and complete them', async () => {
    const g = await guestJoin(tables[0]);
    await request(app).post('/api/public/requests').set(G(g.token)).send({ type: 'assistance' });
    const list = await request(app).get('/api/waiter/requests').set(as(waiter));
    expect(list.body.data).toHaveLength(1);
    expect(list.body.data[0]).toMatchObject({ kind: 'assistance', status: 'open', tableNumber: tables[0].number });
    const id = list.body.data[0]._id;
    expect((await request(app).patch(`/api/waiter/requests/${id}`).set(as(waiter)).send({ status: 'acknowledged' })).body.data).toMatchObject({ status: 'acknowledged', acknowledgedBy: 'Wasim Waiter' });
    expect((await request(app).patch(`/api/waiter/requests/${id}`).set(as(waiter)).send({ status: 'done' })).body.data.status).toBe('done');
    expect((await request(app).get('/api/waiter/requests').set(as(waiter))).body.data).toHaveLength(0);
    expect((await request(app).patch(`/api/waiter/requests/${id}`).set(as(waiter)).send({ status: 'acknowledged' })).status).toBe(409);
    expect((await request(app).get('/api/waiter/requests?status=done').set(as(waiter))).body.data).toHaveLength(1);
    expect((await request(app).patch(`/api/waiter/requests/${id}`).set(as(chef)).send({ status: 'done' })).status).toBe(403);
  });

  it('pressing the button again after completion starts a fresh request', async () => {
    const g = await guestJoin(tables[0]);
    await request(app).post('/api/public/requests').set(G(g.token)).send({ type: 'water' });
    const id = (await ServiceRequest.findOne())._id;
    await request(app).patch(`/api/waiter/requests/${id}`).set(as(waiter)).send({ status: 'done' });
    expect((await request(app).post('/api/public/requests').set(G(g.token)).send({ type: 'water' })).status).toBe(201);
    expect(await ServiceRequest.countDocuments()).toBe(2);
  });

  it('requests are branch- and restaurant-private', async () => {
    const g = await guestJoin(tables[0]);
    await request(app).post('/api/public/requests').set(G(g.token)).send({ type: 'water' });
    const id = String((await ServiceRequest.findOne())._id);
    const other = await Restaurant.create({ name: 'Other', slug: 'other6d' });
    await Branch.create({ restaurant: other._id, name: 'B', code: 'B6D' });
    await User.create({ name: 'O', email: 'o6d@other.local', role: 'owner', restaurant: other._id, passwordHash: await hashPassword('Password@123') });
    const o = await loginAs('o6d@other.local');
    expect((await request(app).get('/api/waiter/requests').set(as(o))).body.data).toHaveLength(0);
    expect((await request(app).patch(`/api/waiter/requests/${id}`).set(as(o)).send({ status: 'done' })).status).toBe(404);
  });

  it('notifications: staff see what is addressed to their role; food ready goes to the table\'s own waiter only', async () => {
    const me = await User.findOne({ email: 'waiter@spicegarden.local' });
    const w2 = await User.create({ name: 'Second Waiter', email: 'w2@spicegarden.local', role: 'waiter', restaurant: ctx.restaurant._id, branches: [ctx.branch._id], passwordHash: await hashPassword('Password@123') });
    const w2login = await loginAs('w2@spicegarden.local');
    await request(app).post(`/api/tables/${tables[0]._id}/assign`).set(as(manager)).send({ waiter: String(me._id) });
    const o = await dineIn(manager, tables[0]);
    for (const status of ['preparing', 'ready']) await request(app).patch(`/api/orders/${o._id}/status`).set(as(chef)).send({ status });
    await new Promise((r) => setTimeout(r, 150));

    const mine = (await request(app).get('/api/waiter/notifications').set(as(waiter))).body.data;
    expect(mine.items.some((n) => n.type === 'food_ready')).toBe(true);
    expect(mine.unread).toBeGreaterThan(0);
    expect((await request(app).get('/api/waiter/notifications').set(as(w2login))).body.data.items.some((n) => n.type === 'food_ready')).toBe(false);
    expect((await request(app).get('/api/waiter/notifications').set(as(manager))).body.data.items.some((n) => n.type === 'food_ready')).toBe(true);
    expect((await request(app).get('/api/waiter/notifications').set(as(chef))).body.data.items.some((n) => n.type === 'food_ready')).toBe(false);

    const read = await request(app).post('/api/waiter/notifications/read').set(as(waiter)).send({});
    expect(read.body.data.updated).toBeGreaterThan(0);
    expect((await request(app).get('/api/waiter/notifications').set(as(waiter))).body.data.unread).toBe(0);
    expect((await request(app).get('/api/waiter/notifications').set(as(manager))).body.data.unread).toBeGreaterThan(0); // reading is per person
    void w2;
  });

  it('a call-waiter request alerts the table\'s waiter and managers', async () => {
    const g = await guestJoin(tables[0]);
    await request(app).post('/api/public/requests').set(G(g.token)).send({ type: 'waiter' });
    const n = await Notification.findOne({ type: 'waiter_requested' });
    expect(n.audienceRoles).toEqual(expect.arrayContaining(['waiter', 'manager']));
    expect(n.payload.tableNumber).toBe(tables[0].number);
  });
});

// ---------------------------------------------------------------------------------------------
describe('waiter dashboard overview', () => {
  it('shows my tables, tables nobody claimed that need attention, ready dishes and requests', async () => {
    const me = await User.findOne({ email: 'waiter@spicegarden.local' });
    await request(app).post(`/api/tables/${tables[0]._id}/assign`).set(as(manager)).send({ waiter: String(me._id) });
    const mineOrder = await dineIn(manager, tables[0]);
    const other = await dineIn(manager, tables[1]); // unclaimed but occupied
    const w2 = await User.create({ name: 'Second Waiter', email: 'w2@spicegarden.local', role: 'waiter', restaurant: ctx.restaurant._id, branches: [ctx.branch._id], passwordHash: await hashPassword('Password@123') });
    await request(app).post(`/api/tables/${tables[2]._id}/assign`).set(as(manager)).send({ waiter: String(w2._id) });
    await dineIn(manager, tables[2]); // someone else's
    for (const id of [mineOrder._id, other._id]) for (const status of ['preparing', 'ready']) await request(app).patch(`/api/orders/${id}/status`).set(as(chef)).send({ status });

    const ov = (await request(app).get('/api/waiter/overview').set(as(waiter))).body.data;
    const numbers = ov.tables.map((t) => t.number).sort();
    expect(numbers).toEqual([tables[0].number, tables[1].number]);
    expect(ov.counts).toMatchObject({ ready: 2, mine: 1 });
    expect(ov.ready.map((r) => r.tableNumber).sort()).toEqual([tables[0].number, tables[1].number]);
    expect(ov.ready[0].items.length).toBeGreaterThan(0);

    const all = (await request(app).get('/api/waiter/overview?scope=all').set(as(waiter))).body.data;
    expect(all.tables).toHaveLength(6);
    expect(all.ready).toHaveLength(3 - 1); // table 3 is not ready yet
  });

  it('is not available to the kitchen', async () => {
    expect((await request(app).get('/api/waiter/overview').set(as(chef))).status).toBe(403);
  });
});

// ---------------------------------------------------------------------------------------------
describe('cash register', () => {
  const open = (actor, openingCash = 100000, extra = {}) => request(app).post('/api/register/open').set(as(actor)).send({ openingCash, ...extra });
  const close = (actor, countedCash, note) => request(app).post('/api/register/close').set(as(actor)).send({ countedCash, note });
  const current = async (actor) => (await request(app).get('/api/register/current').set(as(actor))).body.data;
  async function counterOrder(actor = cashier, qty = 1) {
    return (await staffOrder(actor, { type: 'counter', items: [await item('Cold Coffee', qty)] })).body.data;
  }

  it('opens with a float; only one till per cashier; no till means current is empty', async () => {
    expect(await current(cashier)).toBeNull();
    const r = await open(cashier);
    expect(r.status).toBe(201);
    expect(r.body.data).toMatchObject({ status: 'open', openingCash: 100000, cashierName: 'Chitra Cashier' });
    expect(r.body.data.summary.expectedCash).toBe(100000);
    expect((await open(cashier)).status).toBe(409);
    expect((await current(cashier)).status).toBe('open');
    expect(await current(manager)).toBeNull(); // tills are personal
  });

  it('expected cash = float + cash sales - cash refunds + pay-ins - pay-outs; other tenders stay out of the drawer', async () => {
    await open(cashier);
    const a = await counterOrder(); const b = await counterOrder();
    expect((await payCash(cashier, [a._id])).status).toBe(201);
    const upi = await request(app).post('/api/payments').set(as(cashier)).send({ orderIds: [b._id], method: 'upi', reference: 'UPI123' });
    expect(upi.status).toBe(201);
    let cur = await current(cashier);
    expect(cur.summary).toMatchObject({ cashSales: a.totals.grandTotal, expectedCash: 100000 + a.totals.grandTotal, payments: 2, grossSales: a.totals.grandTotal + b.totals.grandTotal });
    expect(cur.summary.byMethod.map((m) => m.method).sort()).toEqual(['cash', 'upi']);

    expect((await request(app).post('/api/register/movements').set(as(cashier)).send({ type: 'pay_in', amount: 50000, reason: 'Extra change from owner' })).status).toBe(200);
    expect((await request(app).post('/api/register/movements').set(as(cashier)).send({ type: 'pay_out', amount: 20000, reason: 'Milk delivery' })).status).toBe(200);
    cur = await current(cashier);
    expect(cur.summary).toMatchObject({ payIn: 50000, payOut: 20000, expectedCash: 100000 + a.totals.grandTotal + 30000 });
    expect(cur.movements).toHaveLength(2);
  });

  it('a payment is stamped with the till it was taken into', async () => {
    const r = (await open(cashier)).body.data;
    const o = await counterOrder();
    const p = (await payCash(cashier, [o._id])).body.data.payment;
    expect(String((await Payment.findById(p._id)).register)).toBe(r._id);
  });

  it('a cash refund comes out of the drawer of whoever hands the money back', async () => {
    const mReg = (await open(manager, 200000)).body.data;
    const o = await counterOrder();
    const p = (await payCash(cashier, [o._id])).body.data.payment;
    const ref = await request(app).post('/api/refunds').set(as(manager)).set('Idempotency-Key', idem()).send({ paymentId: p._id, amount: 5000, reason: 'Wrong order' });
    expect(ref.status).toBe(201);
    const cur = await current(manager);
    expect(cur._id).toBe(mReg._id);
    expect(cur.summary).toMatchObject({ cashRefunds: 5000, expectedCash: 195000, refunded: 5000 });
  });

  it('closing: an exact count closes cleanly; a difference needs an explanation and is frozen with the report', async () => {
    await open(cashier);
    const o = await counterOrder();
    await payCash(cashier, [o._id]);
    const expected = 100000 + o.totals.grandTotal;
    const short = await close(cashier, expected - 1000);
    expect(short.status).toBe(400); // needs a note
    expect((await current(cashier)).status).toBe('open');
    const done = await close(cashier, expected - 1000, 'Gave wrong change once');
    expect(done.status).toBe(200);
    expect(done.body.data).toMatchObject({ status: 'closed', countedCash: expected - 1000, note: 'Gave wrong change once' });
    expect(done.body.data.summary).toMatchObject({ expectedCash: expected, variance: -1000 });
    expect(await current(cashier)).toBeNull();

    // later activity cannot change a closed shift's report
    await open(cashier);
    const o2 = await counterOrder(); await payCash(cashier, [o2._id]);
    const old = (await request(app).get(`/api/register/${done.body.data._id}`).set(as(cashier))).body.data;
    expect(old.summary.expectedCash).toBe(expected);
    expect(old.paymentList).toHaveLength(1);
  });

  it('an exact count needs no note, and there must be an open till to close', async () => {
    expect((await close(cashier, 0)).status).toBe(409);
    await open(cashier, 50000);
    const r = await close(cashier, 50000);
    expect(r.status).toBe(200);
    expect(r.body.data.summary.variance).toBe(0);
    expect((await request(app).post('/api/register/movements').set(as(cashier)).send({ type: 'pay_in', amount: 100, reason: 'late' })).status).toBe(409);
  });

  it('refuses to pay out more cash than the drawer holds; amounts must be sensible', async () => {
    await open(cashier, 10000);
    const out = (amount, reason = 'Supplier') => request(app).post('/api/register/movements').set(as(cashier)).send({ type: 'pay_out', amount, reason });
    expect((await out(20000)).status).toBe(400);
    expect((await out(5)).status).toBe(400);
    expect((await out(5000, '')).status).toBe(400);
    expect((await out(10000)).status).toBe(200);
    expect((await request(app).post('/api/register/open').set(as(manager)).send({ openingCash: -1 })).status).toBe(400);
    expect((await request(app).post('/api/register/open').set(as(manager)).send({ openingCash: 10.5 })).status).toBe(400);
  });

  it('when the restaurant requires tills, cash needs an open register - other payment methods do not', async () => {
    await Settings.updateOne({ restaurant: ctx.restaurant._id }, { 'pos.requireRegister': true });
    const o = await counterOrder();
    const blocked = await payCash(cashier, [o._id]);
    expect(blocked.status).toBe(409);
    expect(blocked.body.error.code).toBe('REGISTER_CLOSED');
    expect((await request(app).post('/api/payments').set(as(cashier)).send({ orderIds: [o._id], method: 'upi', amount: 1000 })).status).toBe(201);
    await open(cashier);
    expect((await payCash(cashier, [o._id])).status).toBe(201);
  });

  it('by default cash can be taken without a till, but the daily reconciliation flags it as unlinked', async () => {
    const o = await counterOrder();
    expect((await payCash(cashier, [o._id])).status).toBe(201);
    const d = (await request(app).get('/api/register/daily').set(as(manager))).body.data;
    expect(d.unlinkedCash).toMatchObject({ received: o.totals.grandTotal, count: 1 });
    expect(d.registers).toHaveLength(0);
  });

  it('the daily reconciliation puts every till of the day side by side (manager and owner only)', async () => {
    await open(cashier, 100000);
    await open(manager, 50000);
    const o = await counterOrder(); await payCash(cashier, [o._id]);
    await close(manager, 50000);
    const d = (await request(app).get('/api/register/daily').set(as(owner))).body.data;
    expect(d.registers).toHaveLength(2);
    expect(d.open).toBe(1);
    expect(d.totals).toMatchObject({ opening: 150000, cashSales: o.totals.grandTotal, expectedCash: 150000 + o.totals.grandTotal, counted: 50000, variance: 0 });
    expect(d.timezone).toBe('Asia/Kolkata');
    expect((await request(app).get('/api/register/daily').set(as(cashier))).status).toBe(403);
    expect((await request(app).get('/api/register/daily?date=nope').set(as(manager))).status).toBe(400);
    const past = (await request(app).get('/api/register/daily?date=2020-01-01').set(as(manager))).body.data;
    expect(past.registers).toHaveLength(0);
  });

  it('a cashier sees only their own shifts; managers see all and can filter', async () => {
    await open(cashier); await close(cashier, 100000);
    await open(manager); await close(manager, 100000);
    const mine = (await request(app).get('/api/register').set(as(cashier))).body;
    expect(mine.data).toHaveLength(1);
    expect(mine.meta.total).toBe(1);
    const all = (await request(app).get('/api/register').set(as(manager))).body.data;
    expect(all).toHaveLength(2);
    const cashierUser = await User.findOne({ email: 'cashier@spicegarden.local' });
    expect((await request(app).get(`/api/register?cashier=${cashierUser._id}`).set(as(manager))).body.data).toHaveLength(1);
    expect((await request(app).get('/api/register?status=open').set(as(manager))).body.data).toHaveLength(0);
    const managersReg = all.find((r) => r.cashierName === 'Manoj Manager');
    expect((await request(app).get(`/api/register/${managersReg._id}`).set(as(cashier))).status).toBe(404);
    expect((await request(app).get(`/api/register/${managersReg._id}`).set(as(manager))).status).toBe(200);
  });

  it('is closed to the kitchen and waiter, and to another restaurant', async () => {
    for (const who of [chef, waiter]) expect((await open(who)).status).toBe(403);
    await open(cashier);
    const reg = await CashRegister.findOne();
    const other = await Restaurant.create({ name: 'Other', slug: 'other6e' });
    await Branch.create({ restaurant: other._id, name: 'B', code: 'B6E' });
    await User.create({ name: 'O', email: 'o6e@other.local', role: 'owner', restaurant: other._id, passwordHash: await hashPassword('Password@123') });
    const o = await loginAs('o6e@other.local');
    expect((await request(app).get(`/api/register/${reg._id}`).set(as(o))).status).toBe(404);
    expect((await request(app).get('/api/register').set(as(o))).body.data).toHaveLength(0);
  });

  it('opening, pay-outs and closing are audited', async () => {
    await open(cashier);
    await request(app).post('/api/register/movements').set(as(cashier)).send({ type: 'pay_out', amount: 1000, reason: 'Ice' });
    await close(cashier, 99000);
    await new Promise((r) => setTimeout(r, 120));
    const actions = (await AuditLog.find({ action: /^register\./ })).map((a) => a.action).sort();
    expect(actions).toEqual(['register.close', 'register.open', 'register.pay_out']);
  });
});

// ---------------------------------------------------------------------------------------------
describe('real-time floor events', () => {
  let server; let port; let clients = [];
  beforeEach(async () => { clients = []; server = http.createServer(app); initSockets(server); await new Promise((r) => server.listen(0, r)); port = server.address().port; });
  afterEach(async () => { clients.forEach((c) => c.close()); await new Promise((r) => { server.closeAllConnections?.(); server.close(r); }); });
  const connect = (auth) => new Promise((resolve, reject) => {
    const s = ioClient(`http://localhost:${port}`, { auth, transports: ['websocket'], reconnection: false });
    clients.push(s);
    s.on('connect_error', reject); s.on('connected', () => resolve(s));
  });
  const waitFor = (s, ev, pred = () => true, ms = 4000) => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for ${ev}`)), ms);
    s.on(ev, (p) => { if (pred(p)) { clearTimeout(t); resolve(p); } });
  });

  it('the waiter hears a guest\'s call at once; the floor refreshes on transfers; the moved guest is told', async () => {
    const g = await guestJoin(tables[0]);
    await guestOrder(g.token);
    const staff = await connect({ token: waiter.token });
    const guest = await connect({ tableToken: g.token });
    const called = waitFor(staff, 'waiter:requested', (e) => e.kind === 'water');
    await request(app).post('/api/public/requests').set(G(g.token)).send({ type: 'water' });
    expect((await called).tableNumber).toBe(tables[0].number);

    const floorChanged = waitFor(staff, 'table:updated');
    const guestTold = waitFor(guest, 'session:updated');
    await request(app).post('/api/tables/transfer').set(as(waiter)).send({ from: String(tables[0]._id), to: String(tables[1]._id) });
    await floorChanged;
    expect((await guestTold).tableNumber).toBe(tables[1].number);
  });

  it('closing a table tells the guests\' phones; a stranger at another table hears nothing', async () => {
    const g = await guestJoin(tables[0]);
    const other = await guestJoin(tables[1]);
    const guest = await connect({ tableToken: g.token });
    const bystander = await connect({ tableToken: other.token });
    const heard = [];
    bystander.on('session:closed', (e) => heard.push(e));
    const told = waitFor(guest, 'session:closed');
    await request(app).post(`/api/tables/${tables[0]._id}/close-session`).set(as(waiter)).send({});
    await told;
    await new Promise((r) => setTimeout(r, 200));
    expect(heard).toHaveLength(0);
  });

  it('a request being handled is pushed to every waiter of the branch', async () => {
    const g = await guestJoin(tables[0]);
    await request(app).post('/api/public/requests').set(G(g.token)).send({ type: 'assistance' });
    const id = String((await ServiceRequest.findOne())._id);
    const staff = await connect({ token: manager.token });
    const done = waitFor(staff, 'request:updated', (e) => e.status === 'done');
    await request(app).patch(`/api/waiter/requests/${id}`).set(as(waiter)).send({ status: 'done' });
    expect(String((await done).requestId)).toBe(id);
  });
});

// ---------------------------------------------------------------------------------------------
describe('waiter service history', () => {
  it('lists what this waiter served today, with how long the food waited', async () => {
    const a = await dineIn(waiter, tables[0]);
    const b = await dineIn(waiter, tables[1]);
    await cookAndServe(a._id);
    for (const status of ['preparing', 'ready']) await request(app).patch(`/api/orders/${b._id}/status`).set(as(chef)).send({ status });
    const h = (await request(app).get('/api/waiter/history').set(as(waiter))).body.data;
    expect(h).toMatchObject({ served: 1, tablesServed: 1 });
    expect(h.orders[0]).toMatchObject({ orderNo: a.orderNo, tableNumber: tables[0].number });
    expect(h.avgWaitMin).toBeGreaterThanOrEqual(0);
    expect((await request(app).get('/api/waiter/history').set(as(cashier))).body.data.served).toBe(0); // personal
    expect((await request(app).get('/api/waiter/history?date=2020-01-01').set(as(waiter))).body.data.served).toBe(0);
    expect((await request(app).get('/api/waiter/history?date=x').set(as(waiter))).status).toBe(400);
    expect((await request(app).get('/api/waiter/history').set(as(chef))).body.data.served).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
describe('staff price quote', () => {
  const quote = (actor, body) => request(app).post('/api/orders/staff/quote').set(as(actor)).send({ branch: String(ctx.branch._id), ...body });

  it('returns the same totals the placed order gets, with and without a manager discount', async () => {
    const items = [await item('Cold Coffee', 2)];
    const q = (await quote(manager, { items })).body.data;
    const placed = (await staffOrder(manager, { type: 'counter', items })).body.data;
    expect(q.totals.grandTotal).toBe(placed.totals.grandTotal);

    const disc = { type: 'percent', value: 10, reason: 'Regular guest' };
    const qd = (await quote(manager, { items, discount: disc })).body.data;
    expect(qd.totals.discount).toBeGreaterThan(0);
    expect(qd.totals.grandTotal).toBeLessThan(q.totals.grandTotal);
    const placedD = (await staffOrder(manager, { type: 'counter', items, discount: disc })).body.data;
    expect(placedD.totals.grandTotal).toBe(qd.totals.grandTotal);
  });

  it('is refused for a discount the cashier may not give, and for unauthenticated callers', async () => {
    const items = [await item('Cold Coffee')];
    expect((await quote(cashier, { items, discount: { type: 'percent', value: 10, reason: 'x' } })).status).toBe(403);
    expect((await quote(cashier, { items })).status).toBe(200);
    expect((await request(app).post('/api/orders/staff/quote').send({ branch: String(ctx.branch._id), items })).status).toBe(401);
  });
});

describe('kitchen wording for orders without a table', () => {
  it('announces takeaway, counter and delivery by kind, and keeps the table wording for dine-in', async () => {
    const { newOrderText, cancelledText, delayedText } = await import('@rms/shared');
    const items = [{ name: 'Cold Coffee', nameHi: 'कोल्ड कॉफी', quantity: 1 }];
    expect(newOrderText({ orderType: 'takeaway', items }, 'en')).toBe('Attention kitchen staff. New takeaway order received. One Cold Coffee. Please prepare the order.');
    expect(newOrderText({ orderType: 'delivery', items }, 'hi')).toContain('डिलीवरी ऑर्डर');
    expect(newOrderText({ orderType: 'counter', items }, 'en')).not.toMatch(/table/i);
    expect(newOrderText({ orderType: 'dine_in', tableNumber: 2, items }, 'en')).toContain('table number two');
    expect(cancelledText({ orderType: 'counter' }, 'en')).toBe('Attention kitchen staff. The counter order has been cancelled.');
    expect(delayedText({ orderType: 'delivery' }, 'hi')).toContain('डिलीवरी ऑर्डर');
  });
});
