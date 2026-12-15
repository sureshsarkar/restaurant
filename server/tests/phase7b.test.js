import { describe, it, expect, beforeEach } from 'vitest';
import request from 'supertest';
import { app, seeded, loginAs, authed } from './helpers.js';
import { seedMenu } from '../src/seed/menu.seed.js';
import { hashPassword } from '../src/services/auth.service.js';
import { Branch, Customer, LoyaltyTransaction, MenuItem, Notification, Order, Reservation, Restaurant, Review, Table, TableSession, User } from '../src/models/index.js';
import { awardBirthdays, awardForOrder } from '../src/services/loyalty.service.js';
import { expireNoShows } from '../src/services/reservation.service.js';

let ctx; let owner; let manager; let chef; let waiter; let cashier; let tables; let key = 0;
const as = (t) => authed(t.token);
const idem = () => `p7b-key-${Date.now()}-${++key}`;
const mid = async (name) => String((await MenuItem.findOne({ name }).lean())._id);
const bid = () => String(ctx.branch._id);
const get = (a, u) => request(app).get(u).set(as(a));
const post = (a, u, b) => request(app).post(u).set(as(a)).send(b);
const patch = (a, u, b) => request(app).patch(u).set(as(a)).send(b);
const put = (a, u, b) => request(app).put(u).set(as(a)).send(b);
const del = (a, u) => request(app).delete(u).set(as(a));
const soon = (min) => new Date(Date.now() + min * 60_000).toISOString();

const staffOrder = (a, body, k = idem()) => request(app).post('/api/orders/staff').set(as(a)).set('Idempotency-Key', k).send(body);
const quote = (a, body) => post(a, '/api/orders/staff/quote', body);
async function counterOrder(a, extra = {}, k) {
  const res = await staffOrder(a, { type: 'counter', items: [{ menuItem: await mid('Cold Coffee'), quantity: 2 }], ...extra }, k);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.data;
}
async function cookServePay(o) {
  for (const [who, status] of [[chef, 'preparing'], [chef, 'ready'], [waiter, 'served']]) expect((await request(app).patch(`/api/orders/${o._id}/status`).set(as(who)).send({ status })).status).toBe(200);
  const p = await request(app).post('/api/payments').set(as(cashier)).set('Idempotency-Key', idem()).send({ orderIds: [o._id], method: 'cash' });
  expect(p.status, JSON.stringify(p.body)).toBe(201);
}
const mkCustomer = (extra = {}) => Customer.create({ restaurant: ctx.restaurant._id, name: 'Asha', phone: '9876500001', ...extra });
const joinTable = async (t) => (await request(app).post('/api/table-sessions/join').send({ token: t.qrToken })).body.data.sessionToken;
const G = (tok) => ({ 'X-Table-Session': tok });

beforeEach(async () => {
  ctx = await seeded();
  await seedMenu(ctx.restaurant, ctx.branch, { tables: 6 });
  tables = await Table.find({ branch: ctx.branch._id }).sort({ number: 1 });
  [owner, manager, chef, waiter, cashier] = await Promise.all(['owner', 'manager', 'chef', 'waiter', 'cashier'].map((r) => loginAs(`${r}@spicegarden.local`)));
});

// ---------------------------------------------------------------------------------------------
describe('loyalty: earning', () => {
  it('a paid order earns points once, counts the visit and can lift the tier', async () => {
    const c = await mkCustomer({ totalSpent: 1_995_000 });
    const o = await counterOrder(cashier, { customerPhone: c.phone });
    await cookServePay(o);
    const fresh = await Customer.findById(c._id);
    const expected = Math.floor((o.totals.grandTotal * 10) / 10000);
    expect(expected).toBeGreaterThan(0);
    expect(fresh).toMatchObject({ loyaltyPoints: expected, totalOrders: 1, tier: 'gold' });
    expect(fresh.totalSpent).toBe(1_995_000 + o.totals.grandTotal);
    expect(await awardForOrder(o._id)).toBeNull(); // the order was claimed once
    expect((await Customer.findById(c._id)).loyaltyPoints).toBe(expected);
    const ledger = await LoyaltyTransaction.find({ customer: c._id });
    expect(ledger).toHaveLength(1);
    expect(ledger[0]).toMatchObject({ type: 'earn', points: expected, balanceAfter: expected });
  });

  it('concurrent awards for one order still credit once; an order without a phone earns nothing', async () => {
    const c = await mkCustomer();
    const o = await counterOrder(cashier, { customerPhone: c.phone });
    await Promise.all([1, 2, 3, 4, 5].map(() => awardForOrder(o._id)));
    expect(await LoyaltyTransaction.countDocuments({ customer: c._id, type: 'earn' })).toBe(1);
    expect((await Customer.findById(c._id)).totalOrders).toBe(1);
    const anon = await counterOrder(cashier);
    expect(await awardForOrder(anon._id)).toBeNull();
  });

  it('the earn rate comes from the restaurant settings, and switching the programme off stops points', async () => {
    expect((await put(owner, '/api/settings', { loyalty: { pointsPer100: 20 } })).status).toBe(200);
    const c = await mkCustomer();
    const o = await counterOrder(cashier, { customerPhone: c.phone });
    await cookServePay(o);
    expect((await Customer.findById(c._id)).loyaltyPoints).toBe(Math.floor((o.totals.grandTotal * 20) / 10000));
    expect((await put(owner, '/api/settings', { loyalty: { enabled: false } })).status).toBe(200);
    const before = (await Customer.findById(c._id)).loyaltyPoints;
    const o2 = await counterOrder(cashier, { customerPhone: c.phone });
    await cookServePay(o2);
    const after = await Customer.findById(c._id);
    expect(after.loyaltyPoints).toBe(before); // no points while off ...
    expect(after.totalOrders).toBe(2); // ... but the visit still counts
    expect((await put(cashier, '/api/settings', { loyalty: { enabled: true } })).status).toBe(403);
    expect((await put(owner, '/api/settings', { loyalty: { tiers: [{ name: 'gold', minSpent: 1, discountPercent: 1 }, { name: 'gold', minSpent: 2, discountPercent: 1 }] } })).status).toBe(400);
  });

  it('birthday bonus: once per year, only on the day', async () => {
    const today = new Date(); const bday = new Date(Date.UTC(1990, today.getUTCMonth(), today.getUTCDate()));
    const c = await mkCustomer({ birthday: bday });
    const other = await mkCustomer({ phone: '9876500002', name: 'Not today', birthday: new Date(Date.UTC(1990, (today.getUTCMonth() + 5) % 12, 15)) });
    expect(await awardBirthdays()).toBe(1);
    expect(await awardBirthdays()).toBe(0);
    expect((await Customer.findById(c._id)).loyaltyPoints).toBe(100);
    expect((await Customer.findById(other._id)).loyaltyPoints).toBe(0);
    expect(await LoyaltyTransaction.countDocuments({ customer: c._id, type: 'birthday' })).toBe(1);
  });
});

describe('loyalty: redeeming and member discounts at the counter', () => {
  const items = async () => [{ menuItem: await mid('Cold Coffee'), quantity: 2 }];

  it('redeeming turns points into a discount, takes them inside the order, and a replay takes nothing more', async () => {
    const c = await mkCustomer({ loyaltyPoints: 500 });
    const q = await quote(cashier, { items: await items(), customerPhone: c.phone, redeemPoints: 200 });
    expect(q.status).toBe(200);
    expect(q.body.data.manualDiscount).toMatchObject({ type: 'amount', amount: 2000 });
    expect(q.body.data.member).toMatchObject({ points: 500, pointsValue: 5000 });
    const plain = await quote(cashier, { items: await items() });
    expect(plain.body.data.totals.subtotal - q.body.data.totals.subtotal).toBe(0);
    expect(plain.body.data.totals.grandTotal).toBeGreaterThan(q.body.data.totals.grandTotal);
    const k = idem();
    const o = await counterOrder(cashier, { customerPhone: c.phone, redeemPoints: 200 }, k);
    expect(o.totals.discount).toBe(2000);
    expect((await Customer.findById(c._id)).loyaltyPoints).toBe(300);
    const again = await staffOrder(cashier, { type: 'counter', items: await items(), customerPhone: c.phone, redeemPoints: 200 }, k);
    expect(again.status).toBe(200); // idempotent replay
    expect((await Customer.findById(c._id)).loyaltyPoints).toBe(300);
    const ledger = await LoyaltyTransaction.findOne({ customer: c._id, type: 'redeem' });
    expect(ledger).toMatchObject({ points: -200, balanceAfter: 300 });
  });

  it('refuses redemption that is below the minimum, above the balance, without a member, or together with a coupon/discount', async () => {
    const c = await mkCustomer({ loyaltyPoints: 150 });
    const base = async () => ({ type: 'counter', items: await items() });
    expect((await staffOrder(cashier, { ...(await base()), customerPhone: c.phone, redeemPoints: 50 })).status).toBe(400); // minimum is 100
    expect((await staffOrder(cashier, { ...(await base()), customerPhone: c.phone, redeemPoints: 200 })).status).toBe(400); // only 150
    expect((await staffOrder(cashier, { ...(await base()), customerPhone: '9000000000', redeemPoints: 100 })).status).toBe(400); // unknown phone
    expect((await staffOrder(cashier, { ...(await base()), redeemPoints: 100 })).status).toBe(400); // no phone
    expect((await staffOrder(manager, { ...(await base()), customerPhone: c.phone, redeemPoints: 100, discount: { type: 'percent', value: 5, reason: 'x' } })).status).toBe(400);
    expect((await staffOrder(cashier, { ...(await base()), customerPhone: c.phone, redeemPoints: 100, couponCode: 'SAVE10' })).status).toBe(400);
    expect((await Customer.findById(c._id)).loyaltyPoints).toBe(150);
  });

  it('two orders racing for the same points: only one gets them', async () => {
    const c = await mkCustomer({ loyaltyPoints: 150 });
    const body = { type: 'counter', items: await items(), customerPhone: c.phone, redeemPoints: 100 };
    const rs = await Promise.all([1, 2, 3].map(() => staffOrder(cashier, body)));
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1);
    expect((await Customer.findById(c._id)).loyaltyPoints).toBe(50);
    expect(await Order.countDocuments({ 'loyaltyRedeemed.points': 100 })).toBe(1);
  });

  it('cancelling the order gives the points back, once', async () => {
    const c = await mkCustomer({ loyaltyPoints: 300 });
    const o = await counterOrder(cashier, { customerPhone: c.phone, redeemPoints: 200 });
    expect((await Customer.findById(c._id)).loyaltyPoints).toBe(100);
    const cancel = await request(app).patch(`/api/orders/${o._id}/status`).set(as(manager)).send({ status: 'cancelled', reason: 'Guest left' });
    expect(cancel.status, JSON.stringify(cancel.body)).toBe(200);
    await new Promise((r) => setTimeout(r, 200));
    expect((await Customer.findById(c._id)).loyaltyPoints).toBe(300);
    await request(app).patch(`/api/orders/${o._id}/status`).set(as(manager)).send({ status: 'cancelled', reason: 'again' });
    expect((await Customer.findById(c._id)).loyaltyPoints).toBe(300);
    expect(await LoyaltyTransaction.countDocuments({ customer: c._id, type: 'restore' })).toBe(1);
  });

  it('a customer\'s own discount and their tier discount apply by themselves, never on top of a coupon or a manual discount, capped by the POS limit', async () => {
    const c = await mkCustomer({ discountPercent: 10 });
    const q = await quote(cashier, { items: await items(), customerPhone: c.phone });
    expect(q.body.data.manualDiscount).toMatchObject({ type: 'percent', value: 10 });
    expect(q.body.data.totals.discount).toBe(Math.round(q.body.data.totals.subtotal * 0.1));
    const manual = await quote(manager, { items: await items(), customerPhone: c.phone, discount: { type: 'percent', value: 5, reason: 'regular' } });
    expect(manual.body.data.manualDiscount.value).toBe(5);
    const gold = await mkCustomer({ phone: '9876500003', name: 'Gold', tier: 'gold' });
    expect((await quote(cashier, { items: await items(), customerPhone: gold.phone })).body.data.manualDiscount.value).toBe(3);
    await put(owner, '/api/settings', { pos: { maxDiscountPercent: 4 } });
    expect((await quote(cashier, { items: await items(), customerPhone: c.phone })).body.data.manualDiscount.value).toBe(4);
    const o = await counterOrder(cashier, { customerPhone: c.phone });
    expect(o.manualDiscount).toMatchObject({ value: 4, reason: expect.stringContaining('Member') });
  });
});

describe('customers: profiles, points, privacy and analytics', () => {
  it('lookup, list, search and profile; kitchen and waiters have no access', async () => {
    const c = await mkCustomer({ loyaltyPoints: 120, totalOrders: 3, totalSpent: 90000, tier: 'silver' });
    await mkCustomer({ phone: '9876500009', name: 'Bhavna' });
    const lk = await get(cashier, `/api/customers/lookup?phone=${c.phone}`);
    expect(lk.body.data).toMatchObject({ found: true, member: { name: 'Asha', points: 120, pointsValue: 1200, tier: 'silver' } });
    expect((await get(cashier, '/api/customers/lookup?phone=9111111111')).body.data.found).toBe(false);
    const list = await get(manager, '/api/customers?search=bhav');
    expect(list.body.data.map((x) => x.name)).toEqual(['Bhavna']);
    expect((await get(manager, '/api/customers?sort=spent')).body.data[0].name).toBe('Asha');
    expect((await get(manager, `/api/customers?tier=silver`)).body.meta.total).toBe(1);
    const o = await counterOrder(cashier, { customerPhone: c.phone });
    const d = (await get(manager, `/api/customers/${c._id}`)).body.data;
    expect(d.customer.name).toBe('Asha');
    expect(d.orders.map((x) => x.orderNo)).toContain(o.orderNo);
    expect(d.favourites[0]).toMatchObject({ name: 'Cold Coffee', quantity: 2 });
    for (const who of [chef, waiter]) expect((await get(who, '/api/customers')).status).toBe(403);
  });

  it('managers edit profiles and adjust points by hand (never below zero); cashiers cannot', async () => {
    const c = await mkCustomer({ loyaltyPoints: 40 });
    const upd = await patch(manager, `/api/customers/${c._id}`, { email: 'Asha@Example.com', birthday: '1992-04-09', marketingConsent: true, discountPercent: 7 });
    expect(upd.body.data).toMatchObject({ email: 'asha@example.com', marketingConsent: true, customDiscountPercent: 7 });
    expect((await Customer.findById(c._id)).birthday.toISOString().slice(0, 10)).toBe('1992-04-09');
    expect((await patch(cashier, `/api/customers/${c._id}`, { name: 'Asha K' })).status).toBe(200);
    expect((await patch(cashier, `/api/customers/${c._id}`, { discountPercent: 50 })).status).toBe(403);
    expect((await post(manager, `/api/customers/${c._id}/points`, { points: 60, reason: 'Apology for delay' })).body.data.points).toBe(100);
    expect((await post(manager, `/api/customers/${c._id}/points`, { points: -500, reason: 'Too much' })).status).toBe(409);
    expect((await post(manager, `/api/customers/${c._id}/points`, { points: -30 })).status).toBe(400); // reason needed
    expect((await post(cashier, `/api/customers/${c._id}/points`, { points: 1000, reason: 'free points' })).status).toBe(403);
    expect((await Customer.findById(c._id)).loyaltyPoints).toBe(100);
  });

  it('deleting a customer wipes personal details everywhere; only the owner may', async () => {
    const c = await mkCustomer({ email: 'a@b.com', birthday: new Date('1990-01-01') });
    const o = await counterOrder(cashier, { customerPhone: c.phone, customerName: 'Asha' });
    expect((await del(manager, `/api/customers/${c._id}`)).status).toBe(403);
    expect((await del(owner, `/api/customers/${c._id}`)).body.data.deleted).toBe(true);
    const gone = await Customer.findById(c._id);
    expect(gone).toMatchObject({ name: 'Deleted customer', loyaltyPoints: 0 });
    expect(gone.phone).toBeUndefined(); expect(gone.email).toBeUndefined(); expect(gone.birthday).toBeUndefined();
    const ord = await Order.findById(o._id);
    expect(ord.customerPhone).toBeUndefined(); expect(ord.customerName).toBeUndefined();
    expect(ord.totals.grandTotal).toBe(o.totals.grandTotal); // the books keep the amounts
    expect((await get(manager, '/api/customers?search=Deleted')).body.data).toHaveLength(0);
    expect((await patch(manager, `/api/customers/${c._id}`, { name: 'x' })).status).toBe(409);
  });

  it('repeat-customer analytics', async () => {
    await mkCustomer({ phone: '9000000001', name: 'A', totalOrders: 5, totalSpent: 100000, tier: 'silver', loyaltyPoints: 100, lastVisitAt: new Date() });
    await mkCustomer({ phone: '9000000002', name: 'B', totalOrders: 1, totalSpent: 20000, loyaltyPoints: 20, lastVisitAt: new Date() });
    await mkCustomer({ phone: '9000000003', name: 'C' });
    const day = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const a = (await get(manager, `/api/customers/analytics?from=${day}&to=${day}`)).body.data;
    expect(a).toMatchObject({ customers: 3, withOrders: 2, repeatCustomers: 1, repeatRate: 50, avgOrdersPerCustomer: 3, avgSpendPerCustomer: 60000, activeInPeriod: 2, newInPeriod: 3, pointsOutstanding: 120, pointsLiability: 1200 });
    expect(a.top[0]).toMatchObject({ name: 'A', orders: 5 });
    expect(a.tiers.find((t) => t.name === 'silver').customers).toBe(1);
  });

  it('another restaurant\'s customers are invisible', async () => {
    const other = await Restaurant.create({ name: 'Elsewhere', slug: 'elsewhere' });
    const theirs = await Customer.create({ restaurant: other._id, name: 'Theirs', phone: '9111111111' });
    expect((await get(manager, `/api/customers/${theirs._id}`)).status).toBe(404);
    expect((await post(manager, `/api/customers/${theirs._id}/points`, { points: 10, reason: 'nope' })).status).toBe(404);
    expect((await get(manager, '/api/customers?search=Theirs')).body.data).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------------------------
describe('guest reviews', () => {
  async function servedGuestOrder(table = tables[0]) {
    const tok = await joinTable(table);
    const items = [{ menuItem: await mid('Cold Coffee'), quantity: 1 }, { menuItem: await mid('Margherita Pizza'), quantity: 1, size: String((await (await import('../src/models/index.js')).MenuVariant.findOne({ menuItem: await mid('Margherita Pizza'), name: 'Small' }).lean())._id) }];
    const placed = await request(app).post('/api/public/orders').set(G(tok)).set('Idempotency-Key', idem()).send({ items, paymentChoice: 'pay_at_counter' });
    expect(placed.status, JSON.stringify(placed.body)).toBe(201);
    return { tok, order: placed.body.data };
  }
  const serve = async (o) => { for (const [who, status] of [[chef, 'preparing'], [chef, 'ready'], [waiter, 'served']]) await request(app).patch(`/api/orders/${o._id}/status`).set(as(who)).send({ status }); };

  it('rate after the food is served, once; dish ratings feed the menu averages', async () => {
    const { tok, order } = await servedGuestOrder();
    const early = await request(app).post('/api/public/reviews').set(G(tok)).send({ orderId: order._id, rating: 5 });
    expect(early.status).toBe(409); // not served yet
    await serve(order);
    const coffee = await mid('Cold Coffee'); const pizza = await mid('Margherita Pizza');
    const ok = await request(app).post('/api/public/reviews').set(G(tok)).send({ orderId: order._id, rating: 5, comment: 'Lovely', items: [{ menuItem: coffee, rating: 4 }, { menuItem: pizza, rating: 5 }] });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect((await request(app).post('/api/public/reviews').set(G(tok)).send({ orderId: order._id, rating: 1 })).status).toBe(409);
    const mine = (await request(app).get('/api/public/orders').set(G(tok))).body.data;
    expect(mine[0].reviewed).toBe(true); // the guest app stops asking
    expect(mine[0].items.every((i) => i.menuItem)).toBe(true); // and can offer a rating per dish
    expect((await MenuItem.findById(coffee)).rating).toMatchObject({ avg: 4, count: 1 });
    expect((await MenuItem.findById(pizza)).rating).toMatchObject({ avg: 5, count: 1 });
    // a second table rates the coffee too: the average is recomputed from all reviews
    const two = await servedGuestOrder(tables[1]); await serve(two.order);
    await request(app).post('/api/public/reviews').set(G(two.tok)).send({ orderId: two.order._id, rating: 3, items: [{ menuItem: coffee, rating: 2 }] });
    expect((await MenuItem.findById(coffee)).rating).toMatchObject({ avg: 3, count: 2 });
  });

  it('guards: only your own table\'s order, only dishes that were in it, ratings 1-5', async () => {
    const a = await servedGuestOrder(tables[0]); const b = await servedGuestOrder(tables[1]);
    await serve(a.order); await serve(b.order);
    expect((await request(app).post('/api/public/reviews').set(G(a.tok)).send({ orderId: b.order._id, rating: 5 })).status).toBe(404);
    expect((await request(app).post('/api/public/reviews').set(G(a.tok)).send({ orderId: a.order._id, rating: 5, items: [{ menuItem: await mid('French Fries'), rating: 5 }] })).status).toBe(400);
    expect((await request(app).post('/api/public/reviews').set(G(a.tok)).send({ orderId: a.order._id, rating: 6 })).status).toBe(400);
    expect((await request(app).post('/api/public/reviews').send({ orderId: a.order._id, rating: 5 })).status).toBeGreaterThanOrEqual(400);
    expect(await Review.countDocuments()).toBe(0);
  });

  it('a low rating alerts the managers; staff can list reviews, filter and hide an abusive one', async () => {
    const { tok, order } = await servedGuestOrder();
    await serve(order);
    const coffee = await mid('Cold Coffee');
    await request(app).post('/api/public/reviews').set(G(tok)).send({ orderId: order._id, rating: 1, comment: 'Cold food', items: [{ menuItem: coffee, rating: 1 }] });
    expect(await Notification.countDocuments({ type: 'low_rating' })).toBe(1);
    const list = await get(manager, '/api/customers/reviews');
    expect(list.body.data[0]).toMatchObject({ rating: 1, comment: 'Cold food' });
    expect(list.body.summary).toMatchObject({ average: 1, count: 1 });
    expect((await get(manager, '/api/customers/reviews?kind=item')).body.data[0].menuItem).toBe('Cold Coffee');
    expect((await get(manager, '/api/customers/reviews?rating=5')).body.data).toHaveLength(0);
    expect((await get(waiter, '/api/customers/reviews')).status).toBe(403);
    const item = (await get(manager, '/api/customers/reviews?kind=item')).body.data[0];
    expect((await patch(manager, `/api/customers/reviews/${item._id}`, { isVisible: false })).status).toBe(200);
    expect((await MenuItem.findById(coffee)).rating).toMatchObject({ avg: 0, count: 0 });
  });
});

// ---------------------------------------------------------------------------------------------
describe('reservations', () => {
  const book = (a, extra = {}) => post(a, '/api/reservations', { customerName: 'Ravi', phone: '9876543210', guests: 2, start: soon(120), ...extra });
  const floorRow = async (t) => (await get(manager, '/api/tables/floor')).body.data.tables.find((x) => String(x._id) === String(t._id));

  it('books the smallest table that fits and tells the floor', async () => {
    const r = await book(waiter);
    expect(r.status, JSON.stringify(r.body)).toBe(201);
    expect(r.body.data).toMatchObject({ status: 'confirmed', guests: 2, table: { number: 1 } }); // a 2-seater, not a 4-seater
    const big = await book(waiter, { guests: 4, phone: '9876543211' });
    expect(big.body.data.table.number).toBe(5);
    expect(await Notification.countDocuments({ type: 'new_reservation' })).toBe(2);
    const day = new Date(r.body.data.start).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    expect((await get(manager, `/api/reservations?date=${day}`)).body.data.length).toBeGreaterThanOrEqual(2);
  });

  it('never overlaps: the same table, time and even a racing crowd can only be booked once', async () => {
    const t = String(tables[0]._id);
    expect((await book(waiter, { table: t })).status).toBe(201);
    const clash = await book(waiter, { table: t, phone: '9876543299', start: soon(150) });
    expect(clash.status).toBe(409);
    expect((await book(waiter, { table: t, phone: '9876543298', start: soon(120 + 90) })).status).toBe(201); // starts exactly when the first ends
    const racers = await Promise.all([1, 2, 3, 4, 5, 6].map((i) => book(waiter, { table: String(tables[1]._id), phone: `98765433${i}0`, start: soon(600) })));
    expect(racers.map((r) => r.status).sort()).toEqual([201, 409, 409, 409, 409, 409]);
    expect(await Reservation.countDocuments({ table: tables[1]._id })).toBe(1);
  });

  it('validation: past times, too-big parties, double booking by phone, and nobody free', async () => {
    expect((await book(waiter, { start: soon(-60) })).status).toBe(400);
    expect((await book(waiter, { guests: 9 })).status).toBe(409); // no table seats 9
    expect((await book(waiter, { table: String(tables[0]._id), guests: 3 })).status).toBe(400);
    expect((await book(waiter)).status).toBe(201);
    expect((await book(waiter, { start: soon(130) })).status).toBe(409); // the same phone, overlapping time
    expect((await book(waiter, { phone: 'abc' })).status).toBe(400);
    expect((await book(chef)).status).toBe(403);
    const free = (await get(waiter, `/api/reservations/availability?start=${encodeURIComponent(soon(120))}&guests=2`)).body.data.tables;
    expect(free.map((t) => t.number)).not.toContain(1);
    expect(free.length).toBe(5);
  });

  it('changes move to a free slot only; a cancelled booking frees its table; no-shows are marked by hand (after the time) or by the job', async () => {
    const t0 = String(tables[0]._id);
    const r = (await book(waiter, { table: t0 })).body.data;
    expect((await patch(waiter, `/api/reservations/${r._id}`, { guests: 4 })).status).toBe(400); // table 1 seats 2
    const other = (await book(waiter, { table: t0, phone: '9000000011', start: soon(400) })).body.data;
    expect((await patch(waiter, `/api/reservations/${other._id}`, { start: soon(130) })).status).toBe(409); // collides with the first
    expect((await patch(waiter, `/api/reservations/${other._id}`, { start: soon(500), notes: 'Birthday' })).body.data.notes).toBe('Birthday');
    expect((await post(waiter, `/api/reservations/${r._id}/cancel`, { reason: 'Guest called' })).body.data.status).toBe('cancelled');
    expect((await post(waiter, `/api/reservations/${r._id}/cancel`, {})).status).toBe(409);
    expect((await patch(waiter, `/api/reservations/${r._id}`, { guests: 2 })).status).toBe(409); // cancelled bookings are final
    expect((await book(waiter, { table: t0, phone: '9000000012' })).status).toBe(201); // the slot is free again
    // no-show
    const late = (await book(waiter, { table: String(tables[2]._id), phone: '9000000013', start: soon(5) })).body.data;
    expect((await post(waiter, `/api/reservations/${late._id}/no-show`, {})).status).toBe(409); // not due yet
    await Reservation.updateOne({ _id: late._id }, { start: new Date(Date.now() - 20 * 60_000), end: new Date(Date.now() + 70 * 60_000) });
    expect(await expireNoShows()).toBe(1); // 20 minutes late, grace is 15
    expect((await Reservation.findById(late._id)).status).toBe('no_show');
    const manual = (await book(waiter, { table: String(tables[3]._id), phone: '9000000014', start: soon(5) })).body.data;
    await Reservation.updateOne({ _id: manual._id }, { start: new Date(Date.now() - 2 * 60_000) });
    expect((await post(waiter, `/api/reservations/${manual._id}/no-show`, {})).body.data.status).toBe('no_show');
  });

  it('seating a booking opens the dining session and the table; closing the table completes the booking; a taken table rolls back', async () => {
    const t = tables[0];
    const r = (await book(waiter, { table: String(t._id), start: soon(10) })).body.data;
    const s = await post(waiter, `/api/reservations/${r._id}/seat`, {});
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(s.body.data.table).toBe(1);
    expect((await Reservation.findById(r._id)).status).toBe('seated');
    const sess = await TableSession.findOne({ table: t._id, status: 'active' });
    expect(sess.guests).toBe(2);
    expect((await floorRow(t)).status).toBe('occupied');
    expect((await post(waiter, `/api/reservations/${r._id}/seat`, {})).status).toBe(409); // already seated
    const close = await post(manager, `/api/tables/${t._id}/close-session`, {});
    expect(close.status, JSON.stringify(close.body)).toBe(200);
    expect((await Reservation.findById(r._id)).status).toBe('completed');
    // a second party cannot be seated at an occupied table, and stays confirmed
    const walkerTable = tables[1];
    await staffOrder(waiter, { type: 'dine_in', tableId: String(walkerTable._id), items: [{ menuItem: await mid('Cold Coffee'), quantity: 1 }] });
    const r2 = (await book(waiter, { table: String(walkerTable._id), phone: '9000000020', start: soon(10) })).body.data;
    const bad = await post(waiter, `/api/reservations/${r2._id}/seat`, {});
    expect(bad.status).toBe(409);
    expect((await Reservation.findById(r2._id)).status).toBe('confirmed');
  });

  it('walk-ins take a free table at once; with no fit they join the waiting list, in order, and are seated from it', async () => {
    const w = await post(waiter, '/api/reservations/walk-in', { guests: 2 });
    expect(w.status, JSON.stringify(w.body)).toBe(201);
    expect(w.body.data.table).toBe(1);
    expect((await Reservation.findById(w.body.data.reservation._id))).toMatchObject({ kind: 'walk_in', status: 'seated', customerName: 'Walk-in' });
    expect((await post(waiter, '/api/reservations/walk-in', { guests: 30 })).status).toBe(409);
    // fill every 4-seater, so a party of 4 must wait
    for (const t of [tables[4], tables[5]]) expect((await post(waiter, '/api/reservations/walk-in', { guests: 4, table: String(t._id) })).status).toBe(201);
    expect((await post(waiter, '/api/reservations/walk-in', { guests: 4 })).status).toBe(409);
    const a = await post(waiter, '/api/reservations/waitlist', { customerName: 'Meera', phone: '9000000031', guests: 4 });
    const b = await post(waiter, '/api/reservations/waitlist', { customerName: 'Nikhil', phone: '9000000032', guests: 2 });
    expect(a.status).toBe(201);
    expect((await post(waiter, '/api/reservations/waitlist', { customerName: 'Meera', phone: '9000000031', guests: 4 })).status).toBe(409);
    let q = (await get(waiter, '/api/reservations/waitlist')).body.data;
    expect(q.map((x) => x.customerName)).toEqual(['Meera', 'Nikhil']);
    expect(q[0].suggestedTable).toBeNull(); // no 4-seater is free
    expect(q[1].suggestedTable.number).toBe(2); // a 2-seater is free for Nikhil
    // seating Meera now is refused; closing a 4-seater table frees one
    expect((await post(waiter, `/api/reservations/${a.body.data._id}/seat`, {})).status).toBe(409);
    expect((await Reservation.findById(a.body.data._id)).status).toBe('pending');
    await post(manager, `/api/tables/${tables[4]._id}/close-session`, {});
    await post(manager, `/api/tables/${tables[4]._id}/cleaning`, { needed: false });
    q = (await get(waiter, '/api/reservations/waitlist')).body.data;
    expect(q[0].suggestedTable.number).toBe(5);
    const seated = await post(waiter, `/api/reservations/${a.body.data._id}/seat`, {});
    expect(seated.status, JSON.stringify(seated.body)).toBe(200);
    expect(seated.body.data.table).toBe(5);
    expect((await post(waiter, `/api/reservations/waitlist/${b.body.data._id}/remove`, { reason: 'Left' })).body.data.status).toBe('cancelled');
    expect((await get(waiter, '/api/reservations/waitlist')).body.data).toHaveLength(0);
  });

  it('the floor plan shows a table as reserved shortly before its booking, not long before', async () => {
    const t = tables[0];
    await book(waiter, { table: String(t._id), start: soon(20) });
    const near = await floorRow(t);
    expect(near.status).toBe('reserved');
    expect(near.reservation).toMatchObject({ name: 'Ravi', guests: 2 });
    const t2 = tables[1];
    await book(waiter, { table: String(t2._id), phone: '9000000040', start: soon(300) });
    expect((await floorRow(t2)).status).toBe('available');
    expect((await floorRow(tables[2])).reservation).toBeNull();
  });

  it('settings control the default dining window; bookings stay inside their own restaurant', async () => {
    expect((await put(owner, '/api/settings', { reservations: { durationMin: 60 } })).status).toBe(200);
    const r = (await book(waiter)).body.data;
    expect(new Date(r.end) - new Date(r.start)).toBe(60 * 60_000);
    expect((await put(owner, '/api/settings', { reservations: { durationMin: 10 } })).status).toBe(400);
    const other = await Restaurant.create({ name: 'Elsewhere', slug: 'elsewhere' });
    const ob = await Branch.create({ restaurant: other._id, name: 'B', code: 'ELB' });
    await User.create({ name: 'Other Manager', email: 'm@elsewhere.local', role: 'manager', restaurant: other._id, branches: [ob._id], passwordHash: await hashPassword('Password@123') });
    const om = await loginAs('m@elsewhere.local');
    expect((await post(om, `/api/reservations/${r._id}/cancel`, {})).status).toBe(404);
    expect((await get(om, `/api/reservations?branch=${bid()}`)).status).toBeGreaterThanOrEqual(403);
  });
});
