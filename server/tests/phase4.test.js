import http from 'node:http';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { app, seeded, loginAs, authed } from './helpers.js';
import { seedMenu } from '../src/seed/menu.seed.js';
import { initSockets } from '../src/sockets/index.js';
import { Branch, KitchenTicket, MenuItem, Notification, Order, OrderItem, Restaurant, Settings, Table, User } from '../src/models/index.js';
import { hashPassword } from '../src/services/auth.service.js';
import { checkDelayedOrders } from '../src/services/delayed.service.js';

let ctx; let owner; let manager; let chef; let waiter; let cashier; let tables; let key = 0;
const as = (t) => authed(t.token);
const G = (tok) => ({ 'X-Table-Session': tok });
const idem = () => `k4-${Date.now()}-${++key}`;

async function guestOrder(table, names = [['Margherita Pizza', 2], ['Cold Coffee', 1], ['French Fries', 2]], extra = {}) {
  const join = await request(app).post('/api/table-sessions/join').send({ token: table.qrToken });
  const tok = join.body.data.sessionToken;
  const items = [];
  for (const [name, quantity] of names) {
    const it = await MenuItem.findOne({ name }).lean();
    items.push({ menuItem: String(it._id), quantity });
  }
  const res = await request(app).post('/api/public/orders').set(G(tok)).set('Idempotency-Key', idem()).send({ items, ...extra });
  return { tok, order: res.body.data, res };
}
const board = (who, q = '') => request(app).get(`/api/kitchen/board${q}`).set(as(who));
const setT = (who, id, status) => request(app).patch(`/api/kitchen/tickets/${id}/status`).set(as(who)).send({ status });

beforeEach(async () => {
  ctx = await seeded();
  await seedMenu(ctx.restaurant, ctx.branch, { tables: 3 });
  tables = await Table.find({ branch: ctx.branch._id }).sort({ number: 1 });
  [owner, manager, chef, waiter, cashier] = await Promise.all(['owner', 'manager', 'chef', 'waiter', 'cashier'].map((r) => loginAs(`${r}@spicegarden.local`)));
});

describe('kitchen board', () => {
  it('lists active tickets per station with everything the kitchen needs', async () => {
    const { order } = await guestOrder(tables[1], undefined, { specialInstructions: 'Extra cheese please' });
    const res = await board(chef);
    expect(res.status).toBe(200);
    const d = res.body.data;
    expect(d.tickets).toHaveLength(3);
    expect(d.stations.map((s) => s.key)).toEqual(expect.arrayContaining(['main', 'pizza', 'beverage', 'dessert']));
    expect(d.delayedAfterMin).toBe(25);
    expect(d.voice).toMatchObject({ enabled: true, language: 'en' });
    expect(new Date(d.serverTime).getTime()).toBeGreaterThan(Date.now() - 5000);
    const pizza = d.tickets.find((t) => t.station === 'pizza');
    expect(pizza).toMatchObject({ orderNo: order.orderNo, tableNumber: 2, status: 'new', priority: 'normal', paymentStatus: 'unpaid', specialInstructions: 'Extra cheese please' });
    expect(pizza.items[0]).toMatchObject({ name: 'Margherita Pizza', quantity: 2 });
    expect(pizza.items[0].nameHi).toBeTruthy();
    expect(JSON.stringify(d)).not.toMatch(/grandTotal|customerPhone|unitPrice/); // no money or customer data on the kitchen screen
    expect(d.maxSeq).toBe(Math.max(...d.tickets.map((t) => t.seq)));
  });

  it('filters by station and status; tickets come oldest first', async () => {
    await guestOrder(tables[0]); await guestOrder(tables[1]);
    const pizza = (await board(chef, '?station=pizza')).body.data.tickets;
    expect(pizza).toHaveLength(2);
    expect(pizza[0].seq).toBeLessThan(pizza[1].seq);
    expect((await board(chef, '?status=ready')).body.data.tickets).toHaveLength(0);
    expect((await board(chef, '?station=NOPE!')).status).toBe(400);
  });

  it('orders that are not released (auto-accept off) do not reach the board until accepted', async () => {
    await Settings.updateOne({ restaurant: ctx.restaurant._id }, { 'orders.autoAccept': false });
    const { order } = await guestOrder(tables[0]);
    expect((await board(chef)).body.data.tickets).toHaveLength(0);
    await request(app).patch(`/api/orders/${order._id}/status`).set(as(manager)).send({ status: 'confirmed' });
    expect((await board(chef)).body.data.tickets).toHaveLength(3);
  });

  it('is available to kitchen, waiter, manager and owner but not to a cashier or guests', async () => {
    for (const who of [chef, waiter, manager, owner]) expect((await board(who)).status).toBe(200);
    expect((await board(cashier)).status).toBe(403);
    expect((await request(app).get('/api/kitchen/board')).status).toBe(401);
    const { tok } = await guestOrder(tables[0]);
    expect((await request(app).get('/api/kitchen/board').set(G(tok))).status).toBe(401);
  });

  it('never shows another restaurant\'s tickets', async () => {
    await guestOrder(tables[0]);
    const other = await Restaurant.create({ name: 'Other', slug: 'other4' });
    const ob = await Branch.create({ restaurant: other._id, name: 'B', code: 'B4' });
    await User.create({ name: 'O4', email: 'o4@other.local', role: 'owner', restaurant: other._id, passwordHash: await hashPassword('Password@123') });
    const o4 = await loginAs('o4@other.local');
    expect((await board(o4)).body.data.tickets).toHaveLength(0);
    expect((await board(o4, `?branch=${ctx.branch._id}`)).status).toBe(404);
    const t = await KitchenTicket.findOne();
    expect((await setT(o4, t._id, 'preparing')).status).toBe(404);
    expect((await request(app).get(`/api/kitchen/tickets/${t._id}/kot`).set(as(o4))).status).toBe(404);
    expect(ob).toBeTruthy();
  });
});

describe('ticket progress drives the order', () => {
  it('first started station moves the order to preparing; only when every station is ready is the order ready', async () => {
    const { tok, order } = await guestOrder(tables[0]);
    const tickets = (await board(chef)).body.data.tickets;
    const [a, b, c] = tickets;

    const s1 = await setT(chef, a._id, 'preparing');
    expect(s1.status).toBe(200);
    expect(s1.body.data.ticket.status).toBe('preparing');
    expect((await Order.findById(order._id)).status).toBe('preparing');
    expect((await request(app).get(`/api/public/orders/${order._id}`).set(G(tok))).body.data.status).toBe('preparing');

    await setT(chef, a._id, 'ready');
    expect((await Order.findById(order._id)).status).toBe('preparing'); // other stations still cooking
    await setT(chef, b._id, 'ready');
    expect((await Order.findById(order._id)).status).toBe('preparing');
    await setT(chef, c._id, 'ready');
    const done = await Order.findById(order._id);
    expect(done.status).toBe('ready');
    expect(done.readyAt).toBeTruthy();
    expect(done.statusHistory.map((h) => h.status)).toEqual(['placed', 'confirmed', 'preparing', 'ready']);
    expect((await OrderItem.find({ order: order._id })).every((i) => i.status === 'ready')).toBe(true);
    expect((await Table.findById(tables[0]._id)).status).toBe('preparing');
  });

  it('skipping straight to ready records the missing step; taking back a status reverts the order', async () => {
    const { order } = await guestOrder(tables[0], [['Cold Coffee', 1]]);
    const t = (await board(chef)).body.data.tickets[0];
    await setT(chef, t._id, 'ready');
    const o = await Order.findById(order._id);
    expect(o.status).toBe('ready');
    expect(o.statusHistory.map((h) => h.status)).toEqual(['placed', 'confirmed', 'preparing', 'ready']);
    await setT(chef, t._id, 'preparing'); // accidental tap
    const back = await Order.findById(order._id);
    expect(back.status).toBe('preparing');
    expect(back.readyAt).toBeUndefined();
  });

  it('validates transitions, is idempotent for the same status, and stops once the order has left the kitchen', async () => {
    const { order } = await guestOrder(tables[0], [['Cold Coffee', 1]]);
    const t = (await board(chef)).body.data.tickets[0];
    expect((await setT(chef, t._id, 'served')).status).toBe(400); // not a kitchen status
    expect((await setT(chef, t._id, 'new')).body.data.changed).toBe(false); // already new
    await setT(chef, t._id, 'ready');
    const again = await setT(chef, t._id, 'ready');
    expect(again.status).toBe(200);
    expect(again.body.data.changed).toBe(false);
    await request(app).patch(`/api/orders/${order._id}/status`).set(as(waiter)).send({ status: 'served' });
    expect((await setT(chef, t._id, 'preparing')).status).toBe(409);
    expect((await board(chef)).body.data.tickets).toHaveLength(0); // served tickets leave the board
  });

  it('a cancelled order disappears from the board and its tickets cannot be changed', async () => {
    const { order } = await guestOrder(tables[0]);
    const t = (await board(chef)).body.data.tickets[0];
    await request(app).patch(`/api/orders/${order._id}/status`).set(as(manager)).send({ status: 'cancelled', reason: 'Guest left' });
    expect((await board(chef)).body.data.tickets).toHaveLength(0);
    expect((await setT(chef, t._id, 'preparing')).status).toBe(409);
  });

  it('only staff with kitchen:update may change tickets', async () => {
    await guestOrder(tables[0]);
    const t = (await board(chef)).body.data.tickets[0];
    expect((await setT(waiter, t._id, 'preparing')).status).toBe(403);
    expect((await setT(manager, t._id, 'preparing')).status).toBe(200);
    expect((await setT(owner, t._id, 'ready')).status).toBe(200);
  });

  it('two chefs pressing the same button at once cannot corrupt the order state', async () => {
    const { order } = await guestOrder(tables[0], [['Cold Coffee', 1]]);
    const t = (await board(chef)).body.data.tickets[0];
    const results = await Promise.all([setT(chef, t._id, 'ready'), setT(manager, t._id, 'ready'), setT(chef, t._id, 'ready')]);
    expect(results.every((r) => [200, 409].includes(r.status))).toBe(true);
    expect((await Order.findById(order._id)).status).toBe('ready');
    expect((await Order.findById(order._id)).statusHistory.filter((h) => h.status === 'ready')).toHaveLength(1);
  });

  it('priority can be raised; it shows on every ticket of the order', async () => {
    await guestOrder(tables[0]);
    const tickets = (await board(chef)).body.data.tickets;
    expect((await request(app).patch(`/api/kitchen/tickets/${tickets[0]._id}/priority`).set(as(chef)).send({ priority: 'urgent' })).status).toBe(200);
    expect((await board(chef)).body.data.tickets.every((t) => t.priority === 'urgent')).toBe(true);
    expect((await request(app).patch(`/api/kitchen/tickets/${tickets[0]._id}/priority`).set(as(chef)).send({ priority: 'whenever' })).status).toBe(400);
  });
});

describe('notifications', () => {
  it('a "food ready" notification is raised once when the whole order is ready', async () => {
    await guestOrder(tables[1], [['Cold Coffee', 1], ['French Fries', 1]]);
    const tickets = (await board(chef)).body.data.tickets;
    await setT(chef, tickets[0]._id, 'ready');
    expect(await Notification.countDocuments({ type: 'food_ready' })).toBe(0);
    await setT(chef, tickets[1]._id, 'ready');
    await new Promise((r) => setTimeout(r, 200));
    const n = await Notification.find({ type: 'food_ready' });
    expect(n).toHaveLength(1);
    expect(n[0].audienceRoles).toContain('waiter');
    expect(n[0].payload.tableNumber).toBe(2);
  });

  it('order-level "ready" (from the Orders page) also notifies waiters', async () => {
    const { order } = await guestOrder(tables[0], [['Cold Coffee', 1]]);
    await request(app).patch(`/api/orders/${order._id}/status`).set(as(chef)).send({ status: 'preparing' });
    await request(app).patch(`/api/orders/${order._id}/status`).set(as(chef)).send({ status: 'ready' });
    await new Promise((r) => setTimeout(r, 200));
    expect(await Notification.countDocuments({ type: 'food_ready' })).toBe(1);
    expect((await board(chef, '?status=ready')).body.data.tickets).toHaveLength(1);
  });
});

describe('delayed orders', () => {
  const ago = (min) => new Date(Date.now() - min * 60_000);

  it('alerts once per order after the configured threshold, not before', async () => {
    const { order } = await guestOrder(tables[0], [['Cold Coffee', 1]]);
    await Order.updateOne({ _id: order._id }, { releasedToKitchenAt: ago(10) });
    expect(await checkDelayedOrders()).toBe(0);
    await Order.updateOne({ _id: order._id }, { releasedToKitchenAt: ago(26) });
    expect(await checkDelayedOrders()).toBe(1);
    expect(await checkDelayedOrders()).toBe(0); // already alerted
    const n = await Notification.find({ type: 'delayed_order' });
    expect(n).toHaveLength(1);
    expect(n[0].message).toMatch(/26 min/);
    expect((await board(chef)).body.data.tickets[0].delayed).toBe(true);
  });

  it('uses the restaurant\'s own threshold and ignores orders already ready or cancelled', async () => {
    await Settings.updateOne({ restaurant: ctx.restaurant._id }, { 'orders.delayedAfterMin': 5 });
    const a = await guestOrder(tables[0], [['Cold Coffee', 1]]);
    const b = await guestOrder(tables[1], [['French Fries', 1]]);
    await Order.updateMany({}, { releasedToKitchenAt: ago(8) });
    await Order.updateOne({ _id: b.order._id }, { status: 'ready' });
    expect(await checkDelayedOrders()).toBe(1);
    expect((await Order.findById(a.order._id)).delayedNotifiedAt).toBeTruthy();
    expect((await Order.findById(b.order._id)).delayedNotifiedAt).toBeUndefined();
  });

  it('parallel runs still raise a single alert', async () => {
    const { order } = await guestOrder(tables[0], [['Cold Coffee', 1]]);
    await Order.updateOne({ _id: order._id }, { releasedToKitchenAt: ago(40) });
    const runs = await Promise.all([checkDelayedOrders(), checkDelayedOrders(), checkDelayedOrders()]);
    expect(runs.reduce((a, b) => a + b, 0)).toBe(1);
    expect(await Notification.countDocuments({ type: 'delayed_order' })).toBe(1);
  });
});

describe('kitchen order ticket (KOT)', () => {
  it('returns a PDF, counts prints, and is permission checked', async () => {
    await guestOrder(tables[2]);
    const t = (await board(chef, '?station=pizza')).body.data.tickets[0];
    const res = await request(app).get(`/api/kitchen/tickets/${t._id}/kot`).set(as(chef)).buffer().parse((r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/);
    expect(res.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await KitchenTicket.findById(t._id)).printedCount).toBe(1);
    expect((await request(app).get(`/api/kitchen/tickets/${t._id}/kot`).set(as(cashier))).status).toBe(403);
    expect((await request(app).get('/api/kitchen/tickets/nothex/kot').set(as(chef))).status).toBe(400);
  });
});

describe('real-time kitchen events', () => {
  let server; let port;
  beforeEach(async () => { server = http.createServer(app); initSockets(server); await new Promise((r) => server.listen(0, r)); port = server.address().port; });
  afterEach(async () => { await new Promise((r) => { server.closeAllConnections?.(); server.close(r); }); });
  const connect = (auth) => new Promise((resolve, reject) => {
    const s = ioClient(`http://localhost:${port}`, { auth, transports: ['websocket'], reconnection: false });
    s.on('connect_error', reject); s.on('connected', () => resolve(s));
  });
  const waitFor = (s, ev, pred = () => true, ms = 4000) => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout waiting for ${ev}`)), ms);
    s.on(ev, (p) => { if (pred(p)) { clearTimeout(t); resolve(p); } });
  });

  it('the kitchen receives each new ticket instantly, with a unique event id, and sees status changes made elsewhere', async () => {
    const kitchen = await connect({ token: chef.token });
    const seen = [];
    kitchen.on('ticket:created', (e) => seen.push(e));
    const created = waitFor(kitchen, 'ticket:created', (e) => e.ticket.station === 'pizza');
    await guestOrder(tables[1]);
    const ev = await created;
    expect(ev.ticket).toMatchObject({ tableNumber: 2, station: 'pizza', status: 'new' });
    expect(ev.ticket.items[0]).toMatchObject({ name: 'Margherita Pizza', quantity: 2 });
    await new Promise((r) => setTimeout(r, 300));
    expect(seen).toHaveLength(3);
    expect(new Set(seen.map((e) => e.eventId)).size).toBe(3);

    const upd = waitFor(kitchen, 'ticket:updated', (e) => e.ticket._id === String(seen[0].ticket._id) && e.ticket.status === 'preparing');
    await request(app).patch(`/api/kitchen/tickets/${seen[0].ticket._id}/status`).set(as(manager)).send({ status: 'preparing' });
    expect((await upd).ticket.orderStatus).toBe('preparing');
    kitchen.close();
  });

  it('staff of a different restaurant and guests never receive kitchen events', async () => {
    const other = await Restaurant.create({ name: 'Other', slug: 'other4b' });
    await Branch.create({ restaurant: other._id, name: 'B', code: 'B5' });
    await User.create({ name: 'O5', email: 'o5@other.local', role: 'owner', restaurant: other._id, passwordHash: await hashPassword('Password@123') });
    const o5 = await loginAs('o5@other.local');
    const spy = await connect({ token: o5.token });
    const join = await request(app).post('/api/table-sessions/join').send({ token: tables[0].qrToken });
    const guest = await connect({ tableToken: join.body.data.sessionToken });
    const got = [];
    for (const s of [spy, guest]) for (const ev of ['ticket:created', 'ticket:updated', 'order:delayed']) s.on(ev, (e) => got.push(ev, e));
    await guestOrder(tables[1]);
    await new Promise((r) => setTimeout(r, 500));
    expect(got).toHaveLength(0);
    spy.close(); guest.close();
  });

  it('a delayed order is pushed to the branch as order:delayed', async () => {
    const kitchen = await connect({ token: manager.token });
    const { order } = await guestOrder(tables[0], [['Cold Coffee', 1]]);
    await Order.updateOne({ _id: order._id }, { releasedToKitchenAt: new Date(Date.now() - 30 * 60_000) });
    const delayed = waitFor(kitchen, 'order:delayed');
    await checkDelayedOrders();
    expect(await delayed).toMatchObject({ orderNo: order.orderNo, tableNumber: 1 });
    kitchen.close();
  });
});
