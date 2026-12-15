import http from 'node:http';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { app, seeded, loginAs, authed } from './helpers.js';
import { seedMenu } from '../src/seed/menu.seed.js';
import { initSockets } from '../src/sockets/index.js';
import { Branch, Coupon, KitchenTicket, MenuItem, MenuVariant, Notification, Order, OrderItem, Restaurant, Settings, Table, TableSession, User } from '../src/models/index.js';
import { env } from '../src/config/env.js';
import { hashPassword } from '../src/services/auth.service.js';

let ctx; let owner; let manager; let chef; let waiter; let tables; let key = 0;
const as = (t) => authed(t.token);
const idem = () => `test-key-${Date.now()}-${++key}`;
const G = (tok) => ({ 'X-Table-Session': tok });

async function join(table) {
  const res = await request(app).post('/api/table-sessions/join').send({ token: table.qrToken });
  return { res, tok: res.body.data?.sessionToken, session: res.body.data?.session };
}
async function itemByName(name) {
  const item = await MenuItem.findOne({ name }).lean();
  const variants = await MenuVariant.find({ menuItem: item._id }).lean();
  const size = (n) => String(variants.find((v) => v.kind === 'size' && v.name === n)?._id);
  const addOn = (n) => String(variants.find((v) => v.kind === 'addon' && v.name === n)?._id);
  return { id: String(item._id), size, addOn };
}
const order = (tok, body, k = idem()) => request(app).post('/api/public/orders').set(G(tok)).set('Idempotency-Key', k).send(body);

beforeEach(async () => {
  env.PAYMENT_GATEWAY = 'none'; // Phase 3 behaviour: online payment unavailable (Phase 5 tests cover it)
  ctx = await seeded();
  await seedMenu(ctx.restaurant, ctx.branch, { tables: 3 });
  tables = await Table.find({ branch: ctx.branch._id }).sort({ number: 1 });
  [owner, manager, chef, waiter] = await Promise.all(['owner', 'manager', 'chef', 'waiter'].map((r) => loginAs(`${r}@spicegarden.local`)));
});

describe('table sessions (QR scan)', () => {
  it('scanning creates a session; scanning again (another phone) joins the SAME session', async () => {
    const a = await join(tables[0]);
    expect(a.res.status).toBe(200);
    expect(a.res.body.data.table.number).toBe(1);
    expect(a.res.body.data.restaurant.name).toBe('Spice Garden');
    const b = await join(tables[0]);
    expect(b.res.body.data.session.id).toBe(a.res.body.data.session.id);
    expect(await TableSession.countDocuments({ table: tables[0]._id, status: 'active' })).toBe(1);
  });

  it('simultaneous scans still produce exactly one active session', async () => {
    const all = await Promise.all(Array.from({ length: 6 }, () => join(tables[1])));
    expect(new Set(all.map((x) => x.res.body.data.session.id)).size).toBe(1);
    expect(await TableSession.countDocuments({ table: tables[1]._id, status: 'active' })).toBe(1);
  });

  it('rejects unknown, revoked and deactivated QR codes', async () => {
    expect((await request(app).post('/api/table-sessions/join').send({ token: 'a'.repeat(22) })).status).toBe(404);
    expect((await request(app).post('/api/table-sessions/join').send({ token: 'bad' })).status).toBe(400);
    await Table.updateOne({ _id: tables[0]._id }, { qrRevoked: true });
    expect((await join(tables[0])).res.status).toBe(404);
    await Table.updateOne({ _id: tables[1]._id }, { isActive: false });
    expect((await join(tables[1])).res.status).toBe(404);
  });

  it('guest endpoints need a valid session token; staff tokens and forged tokens do not work', async () => {
    expect((await request(app).get('/api/public/menu')).status).toBe(401);
    expect((await request(app).get('/api/public/menu').set(G('garbage'))).status).toBe(401);
    expect((await request(app).get('/api/public/menu').set(G(owner.token))).status).toBe(401); // staff JWT is the wrong audience
    const { tok } = await join(tables[0]);
    expect((await request(app).get('/api/public/menu').set(G(tok))).status).toBe(200);
  });

  it('regenerating the QR invalidates old guest tokens; rescanning rejoins the same dining session', async () => {
    const { tok, session } = await join(tables[0]);
    await request(app).post(`/api/tables/${tables[0]._id}/qr/regenerate`).set(as(owner));
    const stale = await request(app).get('/api/public/menu').set(G(tok));
    expect(stale.status).toBe(401);
    expect(stale.body.error.code).toBe('SESSION_EXPIRED');
    const fresh = await join(await Table.findById(tables[0]._id));
    expect(fresh.session.id).toBe(session.id);
    expect((await request(app).get('/api/public/menu').set(G(fresh.tok))).status).toBe(200);
  });

  it('a closed session invalidates the guest token', async () => {
    const { tok } = await join(tables[0]);
    await TableSession.updateMany({}, { status: 'closed' });
    expect((await request(app).get('/api/public/menu').set(G(tok))).body.error.code).toBe('SESSION_EXPIRED');
  });
});

describe('guest menu', () => {
  it('returns categories/items with sizes and add-ons, and does not leak internals', async () => {
    const { tok } = await join(tables[0]);
    const res = await request(app).get('/api/public/menu').set(G(tok));
    expect(res.body.data.categories).toHaveLength(5);
    const pizza = res.body.data.items.find((i) => i.name === 'Margherita Pizza');
    expect(pizza.sizes.map((s) => s.name)).toEqual(['Small', 'Medium', 'Large']);
    expect(pizza.addOns.map((s) => s.name)).toEqual(['Extra Cheese', 'Extra Toppings']);
    expect(pizza.nameHi).toBeTruthy();
    expect(JSON.stringify(res.body)).not.toMatch(/station|taxCategory|restaurant"|qrToken/);
    expect(res.body.data.paymentOptions.find((o) => o.key === 'pay_now').enabled).toBe(false);
    expect(res.body.data.currency).toBe('INR');
  });

  it('flags sold-out items instead of hiding them; hides archived ones', async () => {
    await MenuItem.updateOne({ name: 'Cold Coffee' }, { isAvailable: false });
    await MenuItem.updateOne({ name: 'Gulab Jamun' }, { isActive: false });
    const { tok } = await join(tables[0]);
    const items = (await request(app).get('/api/public/menu').set(G(tok))).body.data.items;
    expect(items.find((i) => i.name === 'Cold Coffee').isAvailable).toBe(false);
    expect(items.find((i) => i.name === 'Gulab Jamun')).toBeUndefined();
  });
});

describe('quote and pricing (server-side)', () => {
  it('computes line prices, GST (CGST+SGST per configured rule) and tip on the server', async () => {
    const { tok } = await join(tables[0]);
    const pz = await itemByName('Margherita Pizza');
    const cc = await itemByName('Cold Coffee');
    const res = await request(app).post('/api/public/quote').set(G(tok)).send({
      items: [{ menuItem: pz.id, size: pz.size('Large'), addOns: [pz.addOn('Extra Cheese')], quantity: 2 }, { menuItem: cc.id, quantity: 1 }],
      tip: { type: 'percent', value: 10 },
    });
    expect(res.status).toBe(200);
    const t = res.body.data.totals;
    // pizza: 19900 + 20000 + 6000 = 45900 x2 = 91800 ; coffee 14900 -> subtotal 106700
    expect(t.subtotal).toBe(106700);
    const tax = Object.fromEntries(res.body.data.totals.taxes.map((x) => [`${x.name}${x.rateBp}`, x.amount]));
    expect(tax).toEqual({ CGST250: 2295, SGST250: 2295, CGST600: 894, SGST600: 894 });
    expect(t.tip).toBe(10670);
    expect(t.grandTotal).toBe(106700 + 2295 * 2 + 894 * 2 + 10670);
  });

  it('ignores any client-supplied prices/totals', async () => {
    const { tok } = await join(tables[0]);
    const cc = await itemByName('Cold Coffee');
    const res = await request(app).post('/api/public/quote').set(G(tok)).send({ items: [{ menuItem: cc.id, quantity: 1, unitPrice: 1, price: 1 }], totals: { grandTotal: 1 }, subtotal: 1 });
    expect(res.body.data.totals.subtotal).toBe(14900);
  });

  it('validates carts: empty, quantity bounds, foreign/invalid variants, abusive tips', async () => {
    const { tok } = await join(tables[0]);
    const pz = await itemByName('Margherita Pizza');
    const cc = await itemByName('Cold Coffee');
    const q = (b) => request(app).post('/api/public/quote').set(G(tok)).send(b);
    expect((await q({ items: [] })).status).toBe(400);
    expect((await q({ items: [{ menuItem: cc.id, quantity: 0 }] })).status).toBe(400);
    expect((await q({ items: [{ menuItem: cc.id, quantity: 21 }] })).status).toBe(400);
    expect((await q({ items: [{ menuItem: cc.id, quantity: 1, size: pz.size('Large') }] })).status).toBe(400); // size of another item
    expect((await q({ items: [{ menuItem: cc.id, quantity: 1, addOns: [pz.addOn('Extra Cheese')] }] })).status).toBe(400);
    expect((await q({ items: [{ menuItem: pz.id, quantity: 1, addOns: ['x'] }] })).status).toBe(400);
    expect((await q({ items: [{ menuItem: '64b000000000000000000000', quantity: 1 }] })).status).toBe(400);
    expect((await q({ items: [{ menuItem: cc.id, quantity: 1 }], tip: { type: 'percent', value: 90 } })).status).toBe(400);
    expect((await q({ items: [{ menuItem: cc.id, quantity: 1 }], tip: { type: 'amount', value: 99999999 } })).status).toBe(400);
  });

  it('uses the default size when none is chosen; item offers reduce the unit price', async () => {
    const { tok } = await join(tables[0]);
    const pz = await itemByName('Margherita Pizza');
    await MenuItem.updateOne({ _id: pz.id }, { offer: { type: 'percent', value: 10 } });
    const res = await request(app).post('/api/public/quote').set(G(tok)).send({ items: [{ menuItem: pz.id, quantity: 1 }] });
    expect(res.body.data.lines[0].size).toBe('Small');
    expect(res.body.data.lines[0].unitPrice).toBe(17910);
    expect(res.body.data.totals.offerSavings).toBe(1990);
  });

  it('GST is configurable: changing the tax rule changes totals; no rules means no tax', async () => {
    const { tok } = await join(tables[0]);
    const cc = await itemByName('Cold Coffee');
    await Settings.updateOne({ restaurant: ctx.restaurant._id }, { taxRules: [{ key: 'beverage', name: 'GST 18%', components: [{ name: 'CGST', rateBp: 900 }, { name: 'SGST', rateBp: 900 }] }] });
    let r = await request(app).post('/api/public/quote').set(G(tok)).send({ items: [{ menuItem: cc.id, quantity: 1 }] });
    expect(r.body.data.totals.taxTotal).toBe(Math.round(14900 * 0.09) * 2);
    await Settings.updateOne({ restaurant: ctx.restaurant._id }, { taxRules: [] });
    r = await request(app).post('/api/public/quote').set(G(tok)).send({ items: [{ menuItem: cc.id, quantity: 1 }] });
    expect(r.body.data.totals.taxTotal).toBe(0);
    expect(r.body.data.totals.grandTotal).toBe(14900);
  });
});

describe('placing orders', () => {
  const cart = async () => {
    const pz = await itemByName('Margherita Pizza');
    const cc = await itemByName('Cold Coffee');
    const ff = await itemByName('French Fries');
    return { items: [{ menuItem: pz.id, size: pz.size('Large'), quantity: 2, notes: 'Extra Cheese' }, { menuItem: cc.id, quantity: 1 }, { menuItem: ff.id, quantity: 2 }] };
  };

  it('requires an Idempotency-Key', async () => {
    const { tok } = await join(tables[0]);
    const res = await request(app).post('/api/public/orders').set(G(tok)).send(await cart());
    expect(res.status).toBe(400);
  });

  it('places an order: server-priced, released to the kitchen, split into station tickets, table marked preparing', async () => {
    const { tok } = await join(tables[1]);
    const res = await order(tok, { ...(await cart()), paymentChoice: 'pay_at_counter', customerName: 'Asha', specialInstructions: 'Less spicy' });
    expect(res.status).toBe(201);
    const o = res.body.data;
    expect(o.status).toBe('confirmed');
    expect(o.paymentStatus).toBe('unpaid');
    expect(o.orderNo).toMatch(/^\d{8}-001$/);
    expect(o.items).toHaveLength(3);
    expect(o.totals.subtotal).toBe(2 * 39900 + 14900 + 2 * 12900);

    const tickets = await KitchenTicket.find({ order: o._id }).sort({ station: 1 });
    expect(tickets.map((t) => t.station)).toEqual(['beverage', 'main', 'pizza']); // routed by item station
    expect(tickets.find((t) => t.station === 'pizza').items[0]).toMatchObject({ name: 'Margherita Pizza', quantity: 2, notes: 'Extra Cheese' });
    expect(tickets.every((t) => t.tableNumber === 2)).toBe(true);
    expect(new Set(tickets.map((t) => t.seq)).size).toBe(3);
    expect((await Table.findById(tables[1]._id)).status).toBe('preparing');
    const db = await Order.findById(o._id);
    expect(db.statusHistory.map((h) => h.status)).toEqual(['placed', 'confirmed']);
    expect(db.releasedToKitchenAt).toBeTruthy();
    expect(String(db.tableSession)).toBeTruthy();
  });

  it('is idempotent: the same key never creates a second order (even in parallel)', async () => {
    const { tok } = await join(tables[0]);
    const body = await cart();
    const k = idem();
    const results = await Promise.all(Array.from({ length: 5 }, () => order(tok, body, k)));
    expect(results.every((r) => [200, 201].includes(r.status))).toBe(true);
    expect(new Set(results.map((r) => r.body.data._id)).size).toBe(1);
    expect(await Order.countDocuments()).toBe(1);
    expect(await KitchenTicket.countDocuments()).toBe(3);
  });

  it('different keys make separate orders with increasing numbers; several guests share one table session', async () => {
    const a = await join(tables[0]);
    const b = await join(tables[0]);
    const body = { items: [{ menuItem: (await itemByName('Cold Coffee')).id, quantity: 1 }] };
    const o1 = await order(a.tok, body);
    const o2 = await order(b.tok, body);
    expect(o1.body.data.orderNo.endsWith('-001')).toBe(true);
    expect(o2.body.data.orderNo.endsWith('-002')).toBe(true);
    const list = await request(app).get('/api/public/orders').set(G(a.tok));
    expect(list.body.data).toHaveLength(2); // additional orders in the same dining session
  });

  it('rejects out-of-stock items with a clear conflict (nothing is created)', async () => {
    const { tok } = await join(tables[0]);
    await MenuItem.updateOne({ name: 'Cold Coffee' }, { isAvailable: false });
    const res = await order(tok, await cart());
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('OUT_OF_STOCK');
    expect(res.body.error.message).toMatch(/Cold Coffee/);
    expect(await Order.countDocuments()).toBe(0);
  });

  it('online payment is not offered yet; disabled payment options are refused', async () => {
    const { tok } = await join(tables[0]);
    const body = { items: [{ menuItem: (await itemByName('Cold Coffee')).id, quantity: 1 }] };
    expect((await order(tok, { ...body, paymentChoice: 'pay_now' })).status).toBe(400);
    expect((await order(tok, { ...body, paymentChoice: 'pay_after_dining' })).status).toBe(201);
    await Settings.updateOne({ restaurant: ctx.restaurant._id }, { 'payment.allowPayAtCounter': false });
    expect((await order(tok, { ...body, paymentChoice: 'pay_at_counter' })).status).toBe(400);
  });

  it('when auto-accept is off the order waits for staff confirmation, then reaches the kitchen', async () => {
    await Settings.updateOne({ restaurant: ctx.restaurant._id }, { 'orders.autoAccept': false });
    const { tok } = await join(tables[0]);
    const res = await order(tok, await cart());
    expect(res.body.data.status).toBe('placed');
    expect(await KitchenTicket.countDocuments()).toBe(0);
    expect((await Table.findById(tables[0]._id)).status).toBe('occupied');
    const ok = await request(app).patch(`/api/orders/${res.body.data._id}/status`).set(as(chef)).send({ status: 'confirmed' });
    expect(ok.status).toBe(200);
    expect(await KitchenTicket.countDocuments()).toBe(3);
  });

  it('stores customer details only when provided and links a customer by phone', async () => {
    const { tok } = await join(tables[0]);
    const body = { items: [{ menuItem: (await itemByName('Cold Coffee')).id, quantity: 1 }] };
    await order(tok, body);
    expect(await (await import('../src/models/index.js')).Customer.countDocuments()).toBe(0);
    expect((await order(tok, { ...body, customerPhone: 'not-a-phone' })).status).toBe(400);
    await order(tok, { ...body, customerName: 'Ravi', customerPhone: '9876543210' });
    await new Promise((r) => setTimeout(r, 300));
    const c = await (await import('../src/models/index.js')).Customer.findOne({ phone: '9876543210' });
    expect(c.name).toBe('Ravi');
    expect(c.marketingConsent).toBe(false);
  });
});

describe('coupons', () => {
  const mk = (over = {}) => request(app).post('/api/coupons').set(as(owner)).send({ code: 'SAVE10', kind: 'percent', value: 10, minOrderValue: 20000, ...over });
  const cartOf = async (n = 1) => ({ items: [{ menuItem: (await itemByName('Dal Makhani')).id, quantity: n }] }); // 26900 each

  it('admin CRUD with permission checks and rule validation', async () => {
    expect((await mk()).status).toBe(201);
    expect((await mk()).status).toBe(409); // duplicate code
    expect((await mk({ code: 'BAD', value: 500 })).status).toBe(400); // >100%
    expect((await mk({ code: 'HH', kind: 'happy_hour', value: 10 })).status).toBe(400); // window missing
    expect((await request(app).post('/api/coupons').set(as(waiter)).send({ code: 'NOPE', kind: 'flat', value: 100 })).status).toBe(403);
    expect((await request(app).post('/api/coupons').set(as(manager)).send({ code: 'MGR', kind: 'flat', value: 5000 })).status).toBe(201); // managers can manage coupons
    const list = await request(app).get('/api/coupons').set(as(owner));
    expect(list.body.data).toHaveLength(2);
  });

  it('applies on quote (and reports a friendly error without breaking the cart) and on the order', async () => {
    await mk();
    const { tok } = await join(tables[0]);
    const body = await cartOf(1);
    const q = await request(app).post('/api/public/quote').set(G(tok)).send({ ...body, couponCode: 'save10' });
    expect(q.body.data.totals.discount).toBe(2690);
    expect(q.body.data.coupon).toEqual({ code: 'SAVE10', discount: 2690 });
    const bad = await request(app).post('/api/public/quote').set(G(tok)).send({ ...body, couponCode: 'NOPE' });
    expect(bad.status).toBe(200);
    expect(bad.body.data.couponError).toMatch(/Invalid coupon/);
    expect(bad.body.data.totals.discount).toBe(0);

    const strict = await order(tok, { ...body, couponCode: 'NOPE' });
    expect(strict.status).toBe(400);
    const ok = await order(tok, { ...body, couponCode: 'SAVE10' });
    expect(ok.status).toBe(201);
    expect(ok.body.data.coupon).toEqual({ code: 'SAVE10', discount: 2690 });
    expect((await Coupon.findOne({ code: 'SAVE10' })).usedCount).toBe(1);
  });

  it('enforces minimum order value and expiry', async () => {
    await mk({ code: 'BIG', minOrderValue: 100000 });
    await mk({ code: 'OLD', validTo: new Date('2020-01-01').toISOString() });
    const { tok } = await join(tables[0]);
    const body = await cartOf(1);
    expect((await order(tok, { ...body, couponCode: 'BIG' })).body.error.message).toMatch(/more to use/);
    expect((await order(tok, { ...body, couponCode: 'OLD' })).body.error.message).toMatch(/expired/);
  });

  it('usage limit holds under concurrency (only one of many parallel orders gets the coupon)', async () => {
    await mk({ code: 'ONCE', usageLimit: 1 });
    const { tok } = await join(tables[0]);
    const body = { ...(await cartOf(1)), couponCode: 'ONCE' };
    const results = await Promise.all(Array.from({ length: 4 }, () => order(tok, body)));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect((await Coupon.findOne({ code: 'ONCE' })).usedCount).toBe(1);
    expect(await Order.countDocuments()).toBe(1);
  });

  it('per-customer limit uses the mobile number; cancelling an order gives the use back', async () => {
    await mk({ code: 'ONEEACH', perCustomerLimit: 1, usageLimit: 5 });
    const { tok } = await join(tables[0]);
    const body = { ...(await cartOf(1)), couponCode: 'ONEEACH' };
    expect((await order(tok, body)).body.error.message).toMatch(/mobile number/);
    const first = await order(tok, { ...body, customerPhone: '9000000001' });
    expect(first.status).toBe(201);
    expect((await order(tok, { ...body, customerPhone: '9000000001' })).body.error.message).toMatch(/already used/);
    expect((await order(tok, { ...body, customerPhone: '9000000002' })).status).toBe(201);
    const cancel = await request(app).post(`/api/public/orders/${first.body.data._id}/cancel`).set(G(tok)).send({ reason: 'Changed my mind' });
    expect(cancel.status).toBe(200);
    expect((await Coupon.findOne({ code: 'ONEEACH' })).usedCount).toBe(1);
    expect((await order(tok, { ...body, customerPhone: '9000000001' })).status).toBe(201);
  });

  it('first-order coupon only works for numbers without earlier orders', async () => {
    await mk({ code: 'WELCOME', kind: 'first_order', value: 20, minOrderValue: 0 });
    const { tok } = await join(tables[0]);
    const body = { ...(await cartOf(1)), couponCode: 'WELCOME', customerPhone: '9111111111' };
    expect((await order(tok, body)).status).toBe(201);
    expect((await order(tok, body)).body.error.message).toMatch(/first orders/);
  });

  it('used coupons are deactivated instead of deleted', async () => {
    const c1 = (await mk({ code: 'USED' })).body.data;
    const c2 = (await mk({ code: 'FRESH' })).body.data;
    const { tok } = await join(tables[0]);
    await order(tok, { ...(await cartOf(1)), couponCode: 'USED' });
    expect((await request(app).delete(`/api/coupons/${c1._id}`).set(as(owner))).body.data).toEqual({ deactivated: true });
    expect((await request(app).delete(`/api/coupons/${c2._id}`).set(as(owner))).body.data).toEqual({ deleted: true });
    expect((await Coupon.findById(c1._id)).isActive).toBe(false);
  });
});

describe('order lifecycle (staff)', () => {
  const place = async (t = tables[0], extra = {}) => {
    const { tok } = await join(t);
    const res = await order(tok, { items: [{ menuItem: (await itemByName('Cold Coffee')).id, quantity: 1 }], ...extra });
    return { tok, id: res.body.data._id };
  };
  const set = (who, id, status, reason) => request(app).patch(`/api/orders/${id}/status`).set(as(who)).send({ status, reason });

  it('kitchen prepares -> ready, waiter serves; items and tickets follow; guests see each step', async () => {
    const { tok, id } = await place();
    expect((await set(chef, id, 'preparing')).status).toBe(200);
    expect((await KitchenTicket.findOne({ order: id })).status).toBe('preparing');
    expect((await OrderItem.findOne({ order: id })).status).toBe('preparing');
    expect((await request(app).get(`/api/public/orders/${id}`).set(G(tok))).body.data.status).toBe('preparing');
    expect((await set(chef, id, 'ready')).status).toBe(200);
    expect((await Order.findById(id)).readyAt).toBeTruthy();
    expect((await set(chef, id, 'served')).status).toBe(403); // kitchen cannot serve
    expect((await set(waiter, id, 'served')).status).toBe(200);
    expect((await Order.findById(id)).servedAt).toBeTruthy();
    expect((await Order.findById(id)).statusHistory.map((h) => h.status)).toEqual(['placed', 'confirmed', 'preparing', 'ready', 'served']);
  });

  it('rejects invalid transitions and completing an unpaid order', async () => {
    const { id } = await place();
    expect((await set(waiter, id, 'served')).status).toBe(409); // confirmed -> served is not allowed
    expect((await set(chef, id, 'ready')).status).toBe(409);
    await set(chef, id, 'preparing'); await set(chef, id, 'ready'); await set(waiter, id, 'served');
    expect((await set(manager, id, 'completed')).status).toBe(409);
    expect((await set(manager, id, 'completed')).body.error.message).toMatch(/payment/i);
  });

  it('cancellation needs permission and a reason; frees coupon; cannot cancel a served order', async () => {
    const { id } = await place();
    expect((await set(waiter, id, 'cancelled', 'x')).status).toBe(403);
    expect((await set(manager, id, 'cancelled')).status).toBe(400);
    expect((await set(manager, id, 'cancelled', 'Customer left')).status).toBe(200);
    const o = await Order.findById(id);
    expect(o.cancelReason).toBe('Customer left');
    expect((await KitchenTicket.findOne({ order: id })).status).toBe('cancelled');
    expect((await set(manager, id, 'preparing')).status).toBe(409); // terminal
    const b = await place(tables[1]);
    await set(chef, b.id, 'preparing'); await set(chef, b.id, 'ready'); await set(waiter, b.id, 'served');
    expect((await set(manager, b.id, 'cancelled', 'late')).status).toBe(409);
  });

  it('staff order list is branch-scoped, filterable and paginated; detail includes tickets', async () => {
    await place(tables[0]); await place(tables[1]); const c = await place(tables[2]);
    await set(chef, c.id, 'preparing');
    const all = await request(app).get('/api/orders?limit=2').set(as(manager));
    expect(all.body.data).toHaveLength(2);
    expect(all.body.meta.total).toBe(3);
    expect(all.body.data[0].items.length).toBe(1);
    const prep = await request(app).get('/api/orders?status=preparing').set(as(chef));
    expect(prep.body.data).toHaveLength(1);
    const one = await request(app).get(`/api/orders/${c.id}`).set(as(manager));
    expect(one.body.data.tickets).toHaveLength(1);
    expect(one.body.data.table.number).toBe(3);
  });

  it('other restaurants cannot see or change these orders', async () => {
    const { id } = await place();
    const other = await Restaurant.create({ name: 'Other', slug: 'o3' });
    await Branch.create({ restaurant: other._id, name: 'B', code: 'B1' });
    await User.create({ name: 'O3', email: 'o3@other.local', role: 'owner', restaurant: other._id, passwordHash: await hashPassword('Password@123') });
    const o3 = await loginAs('o3@other.local');
    expect((await request(app).get(`/api/orders/${id}`).set(as(o3))).status).toBe(404);
    expect((await set(o3, id, 'cancelled', 'hack')).status).toBe(404);
    expect((await request(app).get(`/api/orders?branch=${ctx.branch._id}`).set(as(o3))).status).toBe(404);
  });
});

describe('guest tracking & cancellation', () => {
  it('guests only see their own table session; cannot read or cancel another table\'s orders', async () => {
    const a = await join(tables[0]); const b = await join(tables[1]);
    const body = { items: [{ menuItem: (await itemByName('Cold Coffee')).id, quantity: 1 }] };
    const o = (await order(a.tok, body)).body.data;
    expect((await request(app).get('/api/public/orders').set(G(b.tok))).body.data).toHaveLength(0);
    expect((await request(app).get(`/api/public/orders/${o._id}`).set(G(b.tok))).status).toBe(404);
    expect((await request(app).post(`/api/public/orders/${o._id}/cancel`).set(G(b.tok)).send({})).status).toBe(404);
  });

  it('guests can cancel before cooking starts, not after', async () => {
    const { tok } = await join(tables[0]);
    const body = { items: [{ menuItem: (await itemByName('Cold Coffee')).id, quantity: 1 }] };
    const a = (await order(tok, body)).body.data;
    expect(a.canCancel).toBe(true);
    expect((await request(app).post(`/api/public/orders/${a._id}/cancel`).set(G(tok)).send({ reason: 'oops' })).body.data.status).toBe('cancelled');
    const b = (await order(tok, body)).body.data;
    await request(app).patch(`/api/orders/${b._id}/status`).set(as(chef)).send({ status: 'preparing' });
    const late = await request(app).post(`/api/public/orders/${b._id}/cancel`).set(G(tok)).send({});
    expect(late.status).toBe(409);
  });

  it('service requests notify staff, are rate limited per type, and "bill" turns the table purple', async () => {
    const { tok } = await join(tables[0]);
    await order(tok, { items: [{ menuItem: (await itemByName('Cold Coffee')).id, quantity: 1 }] });
    expect((await request(app).post('/api/public/requests').set(G(tok)).send({ type: 'water' })).status).toBe(201);
    expect((await request(app).post('/api/public/requests').set(G(tok)).send({ type: 'water' })).status).toBe(429);
    expect((await request(app).post('/api/public/requests').set(G(tok)).send({ type: 'bill' })).status).toBe(201);
    expect((await request(app).post('/api/public/requests').set(G(tok)).send({ type: 'hack' })).status).toBe(400);
    expect(await Notification.countDocuments()).toBe(2);
    expect((await Table.findById(tables[0]._id)).status).toBe('bill_requested');
  });
});

describe('real-time events', () => {
  let server; let port;
  beforeEach(async () => { server = http.createServer(app); initSockets(server); await new Promise((r) => server.listen(0, r)); port = server.address().port; });
  afterEach(async () => { await new Promise((r) => { server.closeAllConnections?.(); server.close(r); }); });

  const connect = (auth) => new Promise((resolve, reject) => {
    const s = ioClient(`http://localhost:${port}`, { auth, transports: ['websocket'], reconnection: false });
    s.on('connect_error', (e) => reject(e)); s.on('connected', () => resolve(s));
  });

  it('staff receive order:created instantly; the guest receives only their own status updates', async () => {
    const guestA = await join(tables[0]); const guestB = await join(tables[1]);
    const staff = await connect({ token: owner.token });
    const gA = await connect({ tableToken: guestA.tok });
    const gB = await connect({ tableToken: guestB.tok });
    const staffGot = new Promise((r) => staff.once('order:created', r));
    const aGot = []; gA.on('order:updated', (e) => aGot.push(e)); const bGot = []; gB.on('order:updated', (e) => bGot.push(e));

    const res = await order(guestA.tok, { items: [{ menuItem: (await itemByName('Cold Coffee')).id, quantity: 1 }] });
    const ev = await staffGot;
    expect(ev).toMatchObject({ orderNo: res.body.data.orderNo, tableNumber: 1, status: 'confirmed' });
    expect(ev.eventId).toBeTruthy(); // for client-side dedupe

    const updated = new Promise((r) => gA.once('order:updated', r));
    await request(app).patch(`/api/orders/${res.body.data._id}/status`).set(as(chef)).send({ status: 'preparing' });
    expect((await updated).status).toBe('preparing');
    await new Promise((r) => setTimeout(r, 200));
    expect(bGot).toHaveLength(0); // other table sees nothing
    [staff, gA, gB].forEach((s) => s.close());
  });

  it('rejects sockets with bad tokens', async () => {
    await expect(connect({ token: 'nope' })).rejects.toThrow();
    await expect(connect({ tableToken: 'nope' })).rejects.toThrow();
    await expect(connect({})).rejects.toThrow();
  });
});
