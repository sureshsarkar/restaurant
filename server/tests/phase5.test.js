import crypto from 'node:crypto';
import http from 'node:http';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { io as ioClient } from 'socket.io-client';
import { app, seeded, loginAs, authed } from './helpers.js';
import { seedMenu } from '../src/seed/menu.seed.js';
import { initSockets } from '../src/sockets/index.js';
import { env } from '../src/config/env.js';
import { Branch, Invoice, KitchenTicket, MenuItem, Notification, Order, Payment, Refund, Restaurant, Table, User, WebhookEvent } from '../src/models/index.js';
import { hashPassword } from '../src/services/auth.service.js';
import { outbox } from '../src/services/mail.service.js';
import * as gateway from '../src/services/gateway.service.js';
import { recoverPendingPayments, allocateOldestFirst } from '../src/services/payment.service.js';

let ctx; let owner; let manager; let chef; let waiter; let cashier; let tables; let key = 0;
const as = (t) => authed(t.token);
const idem = () => `test-key-${Date.now()}-${++key}`;
const G = (tok) => ({ 'X-Table-Session': tok });
const binary = (r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); };

async function join(table) {
  const res = await request(app).post('/api/table-sessions/join').send({ token: table.qrToken });
  return res.body.data.sessionToken;
}
async function place(tok, names = [['Margherita Pizza', 2], ['Cold Coffee', 1]], choice = 'pay_now', extra = {}) {
  const items = [];
  for (const [name, quantity] of names) items.push({ menuItem: String((await MenuItem.findOne({ name }).lean())._id), quantity });
  const res = await request(app).post('/api/public/orders').set(G(tok)).set('Idempotency-Key', idem()).send({ items, paymentChoice: choice, customerName: 'Asha', customerPhone: '9876543210', ...extra });
  expect(res.status).toBe(201);
  return res.body.data;
}
const dbOrder = (id) => Order.findById(id);
const intent = (tok, body = {}, k = idem()) => request(app).post('/api/public/payments/intent').set(G(tok)).set('Idempotency-Key', k).send(body);
const mockComplete = (tok, paymentId, outcome = 'success') => request(app).post('/api/public/payments/mock-complete').set(G(tok)).send({ paymentId, outcome });
const verify = (tok, b) => request(app).post('/api/public/payments/verify').set(G(tok)).send(b);
/** Full online payment through the real endpoints (test gateway stands in for Razorpay Checkout). */
async function payOnline(tok, body = {}) {
  const i = await intent(tok, body);
  expect(i.status).toBe(201);
  const m = await mockComplete(tok, i.body.data.paymentId);
  const v = await verify(tok, { gatewayOrderId: m.body.data.gatewayOrderId, paymentId: m.body.data.paymentId, signature: m.body.data.signature });
  return { intent: i.body.data, mock: m.body.data, verify: v };
}
const sendWebhook = (event, { secret, id = `evt_${crypto.randomUUID()}`, raw } = {}) => {
  const body = raw ?? JSON.stringify(event);
  const sig = secret === null ? 'bad' : secret ? crypto.createHmac('sha256', secret).update(body).digest('hex') : gateway.mockSignWebhook(body);
  return request(app).post('/api/webhooks/razorpay').set('Content-Type', 'application/json').set('X-Razorpay-Signature', sig).set('X-Razorpay-Event-Id', id).send(body);
};
const captured = (gatewayOrderId, id, amount) => ({ event: 'payment.captured', payload: { payment: { entity: { id, order_id: gatewayOrderId, amount, method: 'upi', status: 'captured' } } } });

beforeEach(async () => {
  env.PAYMENT_GATEWAY = 'mock';
  gateway._mock.reset();
  outbox.length = 0;
  ctx = await seeded();
  await seedMenu(ctx.restaurant, ctx.branch, { tables: 4 });
  tables = await Table.find({ branch: ctx.branch._id }).sort({ number: 1 });
  [owner, manager, chef, waiter, cashier] = await Promise.all(['owner', 'manager', 'chef', 'waiter', 'cashier'].map((r) => loginAs(`${r}@spicegarden.local`)));
});
afterEach(() => { gateway._setHttpForTests(null); env.PAYMENT_GATEWAY = 'mock'; delete env.RAZORPAY_KEY_ID; delete env.RAZORPAY_KEY_SECRET; delete env.RAZORPAY_WEBHOOK_SECRET; });

describe('online payment: prepaid orders are released only after verified payment', () => {
  it('a prepaid order is held back from the kitchen until the payment is verified', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok);
    expect(o.status).toBe('placed');
    expect(o.paymentStatus).toBe('pending');
    expect(await KitchenTicket.countDocuments()).toBe(0);
    expect((await request(app).get('/api/kitchen/board').set(as(chef))).body.data.tickets).toHaveLength(0);

    const r = await payOnline(tok);
    expect(r.verify.status).toBe(200);
    expect(r.verify.body.data).toMatchObject({ status: 'captured', alreadyProcessed: false });
    const fresh = await dbOrder(o._id);
    expect(fresh).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' });
    expect(fresh.totals.paid).toBe(fresh.totals.grandTotal);
    expect(await KitchenTicket.countDocuments()).toBeGreaterThan(0);
    expect((await request(app).get('/api/kitchen/board').set(as(chef))).body.data.tickets.length).toBeGreaterThan(0);
  });

  it('the amount is always computed on the server; the browser can only pick how much of the balance to pay', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok);
    const total = (await dbOrder(o._id)).totals.grandTotal;
    const i = await intent(tok);
    expect(i.body.data).toMatchObject({ amount: total, currency: 'INR', provider: 'mock', testMode: true });
    expect((await intent(tok, { amount: total + 100 })).status).toBe(400);
    expect((await intent(tok, { amount: 0 })).status).toBe(400);
    expect((await intent(tok, { amount: 50 })).status).toBe(400); // below Razorpay's Re.1 minimum
    expect((await intent(tok, { orderIds: ['64b64b64b64b64b64b64b64b'] })).status).toBe(404);
    expect((await request(app).post('/api/public/payments/intent').set(G(tok)).send({})).status).toBe(201); // key is optional
  });

  it('asking twice with the same key (or the same request) returns the same payment attempt', async () => {
    const tok = await join(tables[0]);
    await place(tok);
    const k = idem();
    const a = await intent(tok, {}, k);
    const b = await intent(tok, {}, k);
    const c = await intent(tok, {}, idem());
    expect(b.body.data.paymentId).toBe(a.body.data.paymentId);
    expect(c.body.data.paymentId).toBe(a.body.data.paymentId);
    expect(await Payment.countDocuments()).toBe(1);
  });

  it('rejects a forged signature and does not mark anything paid; the real one works and is idempotent', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok);
    const i = (await intent(tok)).body.data;
    const m = (await mockComplete(tok, i.paymentId)).body.data;

    const forged = await verify(tok, { gatewayOrderId: m.gatewayOrderId, paymentId: m.paymentId, signature: 'a'.repeat(64) });
    expect(forged.status).toBe(400);
    expect(forged.body.error.code).toBe('SIGNATURE_INVALID');
    const swapped = await verify(tok, { gatewayOrderId: m.gatewayOrderId, paymentId: 'pay_someone_elses_123', signature: m.signature });
    expect(swapped.status).toBe(400);
    expect((await dbOrder(o._id)).paymentStatus).toBe('pending');

    const good = { gatewayOrderId: m.gatewayOrderId, paymentId: m.paymentId, signature: m.signature };
    const [one, two] = await Promise.all([verify(tok, good), verify(tok, good)]);
    expect([one.status, two.status]).toEqual([200, 200]);
    expect([one.body.data.alreadyProcessed, two.body.data.alreadyProcessed].sort()).toEqual([false, true]);
    const fresh = await dbOrder(o._id);
    expect(fresh.totals.paid).toBe(fresh.totals.grandTotal); // credited once, not twice
    expect(await Payment.countDocuments({ status: 'captured' })).toBe(1);
    expect(await Notification.countDocuments({ type: 'payment_received' })).toBe(1);
  });

  it("another table's guest cannot verify, read or fail this payment", async () => {
    const tok = await join(tables[0]);
    const other = await join(tables[1]);
    await place(tok);
    const i = (await intent(tok)).body.data;
    const m = (await mockComplete(tok, i.paymentId)).body.data;
    expect((await verify(other, { gatewayOrderId: m.gatewayOrderId, paymentId: m.paymentId, signature: m.signature })).status).toBe(404);
    expect((await request(app).get(`/api/public/payments/${i.paymentId}`).set(G(other))).status).toBe(404);
    expect((await mockComplete(other, i.paymentId)).status).toBe(404);
    expect((await request(app).post('/api/public/payments/failed').set(G(other)).send({ gatewayOrderId: m.gatewayOrderId })).status).toBe(404);
    expect((await request(app).post('/api/public/payments/intent').send({})).status).toBe(401);
  });

  it('a declined payment is recorded as failed, the order stays held, and the guest can try again', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok);
    const i = (await intent(tok)).body.data;
    const m = (await mockComplete(tok, i.paymentId, 'failure')).body.data;
    expect(m.outcome).toBe('failure');
    const f = await request(app).post('/api/public/payments/failed').set(G(tok)).send({ gatewayOrderId: m.gatewayOrderId, reason: 'Declined by bank' });
    expect(f.body.data.status).toBe('failed');
    expect(await dbOrder(o._id)).toMatchObject({ paymentStatus: 'failed', status: 'placed' });
    expect(await Notification.countDocuments({ type: 'payment_failed' })).toBe(1);
    expect(await KitchenTicket.countDocuments()).toBe(0);

    const retry = await payOnline(tok);
    expect(retry.verify.status).toBe(200);
    expect(retry.intent.paymentId).not.toBe(i.paymentId);
    expect(await dbOrder(o._id)).toMatchObject({ paymentStatus: 'paid', status: 'confirmed' });
  });

  it('partial payments and split bills: the order is released only when fully paid; money is spread oldest order first', async () => {
    const tok = await join(tables[0]);
    const a = await place(tok, [['Margherita Pizza', 2]]);
    const b = await place(tok, [['Cold Coffee', 2]]);
    const [oa, ob] = await Promise.all([dbOrder(a._id), dbOrder(b._id)]);
    const half = Math.floor(oa.totals.grandTotal / 2);
    const first = await payOnline(tok, { orderIds: [a._id], amount: half });
    expect(first.verify.body.data.status).toBe('captured');
    expect(await dbOrder(a._id)).toMatchObject({ paymentStatus: 'partial', status: 'placed' });
    expect(await KitchenTicket.countDocuments()).toBe(0); // not fully paid -> still held

    const bill = (await request(app).get('/api/public/bill').set(G(tok))).body.data;
    expect(bill.outstanding).toBe(oa.totals.grandTotal - half + ob.totals.grandTotal);
    expect(bill.gateway).toEqual({ enabled: true, testMode: true });

    // "pay the rest of the table": oldest order first
    await payOnline(tok);
    expect(await dbOrder(a._id)).toMatchObject({ paymentStatus: 'paid', status: 'confirmed' });
    expect(await dbOrder(b._id)).toMatchObject({ paymentStatus: 'paid', status: 'confirmed' });
    expect((await request(app).get('/api/public/bill').set(G(tok))).body.data.outstanding).toBe(0);
    expect((await intent(tok)).status).toBe(400); // nothing left to pay
  });

  it('allocateOldestFirst never gives an order more than it owes', () => {
    const mk = (id, created, grand, paid = 0) => ({ _id: id, createdAt: new Date(created), totals: { grandTotal: grand, paid } });
    const r = allocateOldestFirst([mk('b', 2, 500), mk('a', 1, 300, 100)], 600);
    expect(r.allocations).toEqual([{ order: 'a', amount: 200 }, { order: 'b', amount: 400 }]);
    expect(allocateOldestFirst([mk('a', 1, 300)], 900)).toMatchObject({ unallocated: 600 });
  });

  it('a payment that was started, then the bill was settled in cash: the late online payment is captured but flagged for refund, never double-credited', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok, [['Margherita Pizza', 2]], 'pay_at_counter');
    const i = (await intent(tok)).body.data;
    const m = (await mockComplete(tok, i.paymentId)).body.data;
    const cash = await request(app).post('/api/payments').set(as(cashier)).set('Idempotency-Key', idem()).send({ orderIds: [o._id], method: 'cash' });
    expect(cash.status).toBe(201);

    const late = await verify(tok, { gatewayOrderId: m.gatewayOrderId, paymentId: m.paymentId, signature: m.signature });
    expect(late.status).toBe(200);
    expect(late.body.data.excess).toBe(i.amount);
    const fresh = await dbOrder(o._id);
    expect(fresh.totals.paid).toBe(fresh.totals.grandTotal);
    expect(await Notification.countDocuments({ type: 'payment_excess' })).toBe(1);
    const rec = await request(app).get('/api/payments/reconciliation').set(as(manager));
    expect(rec.body.data.issues.refundsDue.find((x) => x.kind === 'excess').amount).toBe(i.amount);

    // the excess can be refunded without touching the order
    const p = await Payment.findById(i.paymentId);
    const rf = await request(app).post('/api/refunds').set(as(manager)).send({ paymentId: String(p._id), reason: 'Paid twice' });
    expect(rf.status).toBe(201);
    expect(rf.body.data.refund.status).toBe('processed');
    expect((await dbOrder(o._id)).totals.refunded).toBe(0);
    expect((await request(app).get('/api/payments/reconciliation').set(as(manager))).body.data.issues.refundsDue.filter((x) => x.kind === 'excess')).toHaveLength(0);
  });
});

describe('webhooks', () => {
  it('rejects a bad or missing signature and a tampered body, and changes nothing', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok);
    const i = (await intent(tok)).body.data;
    const ev = captured(i.gatewayOrderId, 'pay_hook_1', i.amount);
    expect((await sendWebhook(ev, { secret: null })).status).toBe(400);
    expect((await sendWebhook(ev, { secret: 'not-the-secret' })).status).toBe(400);
    const raw = JSON.stringify(ev);
    const sig = gateway.mockSignWebhook(raw);
    const tampered = await request(app).post('/api/webhooks/razorpay').set('Content-Type', 'application/json').set('X-Razorpay-Signature', sig).send(raw.replace(String(i.amount), '1'));
    expect(tampered.status).toBe(400);
    expect((await request(app).post('/api/webhooks/razorpay').set('Content-Type', 'application/json').send(raw)).status).toBe(400);
    expect((await dbOrder(o._id)).paymentStatus).toBe('pending');
    expect(await WebhookEvent.countDocuments()).toBe(0);
  });

  it('a signed payment.captured webhook pays the order even though the browser never came back', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok);
    const i = (await intent(tok)).body.data;
    const r = await sendWebhook(captured(i.gatewayOrderId, 'pay_hook_2', i.amount));
    expect(r.status).toBe(200);
    expect(r.body.outcome).toBe('captured');
    expect(await dbOrder(o._id)).toMatchObject({ paymentStatus: 'paid', status: 'confirmed' });
    const p = await Payment.findOne();
    expect(p).toMatchObject({ status: 'captured', providerPaymentId: 'pay_hook_2', gatewayMethod: 'upi' });
    expect(await Invoice.countDocuments({ type: 'invoice' })).toBe(1);
  });

  it('the same event delivered again is acknowledged but not processed twice; webhook + browser callback credit once', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok);
    const i = (await intent(tok)).body.data;
    const m = (await mockComplete(tok, i.paymentId)).body.data;
    const ev = captured(i.gatewayOrderId, m.paymentId, i.amount);
    const id = 'evt_dup_1';
    const [w1, w2, v] = await Promise.all([sendWebhook(ev, { id }), sendWebhook(ev, { id }), verify(tok, { gatewayOrderId: m.gatewayOrderId, paymentId: m.paymentId, signature: m.signature })]);
    expect([w1.status, w2.status]).toSatisfy((s) => s.every((x) => [200, 409].includes(x)));
    expect(v.status).toBe(200);
    const again = await sendWebhook(ev, { id });
    expect(again.status).toBe(200);
    expect(again.body.duplicate).toBe(true);
    const fresh = await dbOrder(o._id);
    expect(fresh.totals.paid).toBe(fresh.totals.grandTotal);
    expect(await Payment.countDocuments({ status: 'captured' })).toBe(1);
    expect(await Invoice.countDocuments({ type: 'invoice' })).toBe(1);
    expect(await WebhookEvent.countDocuments({ eventId: id })).toBe(1);
  });

  it('a webhook whose amount differs from what was ordered is refused and credits nothing', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok);
    const i = (await intent(tok)).body.data;
    const r = await sendWebhook(captured(i.gatewayOrderId, 'pay_hook_3', i.amount - 100));
    expect(r.status).toBe(200);
    expect(r.body.outcome).toBe('rejected');
    expect((await dbOrder(o._id)).paymentStatus).toBe('pending');
    expect((await Payment.findOne()).status).not.toBe('captured');
  });

  it('payment.failed marks the attempt failed; events for unknown orders are ignored', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok);
    const i = (await intent(tok)).body.data;
    const f = await sendWebhook({ event: 'payment.failed', payload: { payment: { entity: { id: 'pay_f1', order_id: i.gatewayOrderId, error_description: 'Insufficient funds' } } } });
    expect(f.body.outcome).toBe('failed');
    expect(await Payment.findOne()).toMatchObject({ status: 'failed', failureReason: 'Insufficient funds' });
    expect((await dbOrder(o._id)).paymentStatus).toBe('failed');
    expect((await sendWebhook(captured('order_unknown', 'pay_x', 100))).body.outcome).toBe('ignored');
    expect((await sendWebhook({ event: 'something.else', payload: {} })).body.outcome).toBe('ignored');
    expect((await sendWebhook(null, { raw: '{not json' })).status).toBe(400);
  });

  it('a late "captured" webhook still wins after the attempt was marked failed', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok);
    const i = (await intent(tok)).body.data;
    await sendWebhook({ event: 'payment.failed', payload: { payment: { entity: { id: 'pay_f2', order_id: i.gatewayOrderId } } } });
    await sendWebhook(captured(i.gatewayOrderId, 'pay_late', i.amount));
    expect(await dbOrder(o._id)).toMatchObject({ paymentStatus: 'paid', status: 'confirmed' });
  });
});

describe('pending payment recovery', () => {
  it('finds a payment the gateway took but neither the webhook nor the browser reported', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok);
    const i = (await intent(tok)).body.data;
    await mockComplete(tok, i.paymentId); // customer paid, then closed the page
    expect((await dbOrder(o._id)).paymentStatus).toBe('pending');
    expect(await recoverPendingPayments(new Date())).toMatchObject({ recovered: 0 }); // too fresh: give the webhook a chance first
    const stats = await recoverPendingPayments(new Date(Date.now() + 10 * 60_000));
    expect(stats.recovered).toBe(1);
    expect(await dbOrder(o._id)).toMatchObject({ paymentStatus: 'paid', status: 'confirmed' });
    expect(await recoverPendingPayments(new Date(Date.now() + 10 * 60_000))).toMatchObject({ recovered: 0, expired: 0 });
  });

  it('abandoned attempts expire, and a prepaid order nobody paid is cancelled instead of sitting on the table', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok);
    await intent(tok);
    const stats = await recoverPendingPayments(new Date(Date.now() + 40 * 60_000));
    expect(stats).toMatchObject({ expired: 1, cancelledOrders: 1 });
    expect(await dbOrder(o._id)).toMatchObject({ status: 'cancelled' });
    expect((await Payment.findOne()).status).toBe('failed');
  });

  it('never cancels an order that has money on it', async () => {
    const tok = await join(tables[0]);
    const a = await place(tok, [['Margherita Pizza', 2]]);
    const half = Math.floor((await dbOrder(a._id)).totals.grandTotal / 2);
    await payOnline(tok, { amount: half });
    const stats = await recoverPendingPayments(new Date(Date.now() + 90 * 60_000));
    expect(stats.cancelledOrders).toBe(0);
    expect((await dbOrder(a._id)).status).toBe('placed');
  });

  it('the manual recover endpoint is permission checked', async () => {
    expect((await request(app).post('/api/payments/recover').set(as(chef))).status).toBe(403);
    expect((await request(app).post('/api/payments/recover').set(as(cashier))).status).toBe(200);
  });
});

describe('payments taken by staff', () => {
  it('cash at the counter settles the bill, releases nothing twice, and issues the invoice', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok, undefined, 'pay_at_counter');
    expect((await dbOrder(o._id)).status).toBe('confirmed'); // postpaid goes straight to the kitchen
    const k = idem();
    const r = await request(app).post('/api/payments').set(as(cashier)).set('Idempotency-Key', k).send({ orderIds: [o._id], method: 'cash', reference: 'drawer-1' });
    expect(r.status).toBe(201);
    expect(r.body.data.payment).toMatchObject({ provider: 'manual', method: 'cash', status: 'captured', receivedBy: String((await User.findOne({ email: 'cashier@spicegarden.local' }))._id) });
    expect(r.body.data.invoiceIds).toHaveLength(1);
    expect((await dbOrder(o._id)).paymentStatus).toBe('paid');
    expect(await KitchenTicket.countDocuments({ order: o._id })).toBeGreaterThan(0);
    const tickets = await KitchenTicket.countDocuments();

    const replay = await request(app).post('/api/payments').set(as(cashier)).set('Idempotency-Key', k).send({ orderIds: [o._id], method: 'cash' });
    expect(replay.status).toBe(200);
    expect(replay.body.data.replay).toBe(true);
    expect(await Payment.countDocuments()).toBe(1);
    expect(await KitchenTicket.countDocuments()).toBe(tickets);
    const again = await request(app).post('/api/payments').set(as(cashier)).send({ orderIds: [o._id], method: 'cash' });
    expect(again.status).toBe(409); // already fully paid
  });

  it('takes part payments, refuses overpayment, and pays several orders at once', async () => {
    const tok = await join(tables[0]);
    const a = await place(tok, [['Margherita Pizza', 2]], 'pay_after_dining');
    const b = await place(tok, [['Cold Coffee', 2]], 'pay_after_dining');
    const [oa, ob] = await Promise.all([dbOrder(a._id), dbOrder(b._id)]);
    const total = oa.totals.grandTotal + ob.totals.grandTotal;
    const bad = await request(app).post('/api/payments').set(as(cashier)).send({ orderIds: [a._id, b._id], method: 'upi', amount: total + 1 });
    expect(bad.status).toBe(400);
    expect((await request(app).post('/api/payments').set(as(cashier)).send({ orderIds: [a._id, b._id], method: 'cash', amount: 1.5 })).status).toBe(400);
    const part = await request(app).post('/api/payments').set(as(cashier)).send({ orderIds: [a._id, b._id], method: 'upi', amount: 1000, reference: 'UPI123' });
    expect(part.status).toBe(201);
    expect(await dbOrder(a._id)).toMatchObject({ paymentStatus: 'partial' });
    expect(part.body.data.invoiceIds).toHaveLength(0); // no invoice until an order is fully paid
    const rest = await request(app).post('/api/payments').set(as(cashier)).send({ orderIds: [a._id, b._id], method: 'cash' });
    expect(rest.body.data.payment.amount).toBe(total - 1000);
    expect(rest.body.data.invoiceIds).toHaveLength(1); // both orders paid together -> one bill
    const inv = await Invoice.findOne();
    expect(inv.orders).toHaveLength(2);
    expect(inv.grandTotal).toBe(total);
  });

  it('only people with the payment permission, in the right restaurant, can take payments', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok, undefined, 'pay_at_counter');
    expect((await request(app).post('/api/payments').set(as(waiter)).send({ orderIds: [o._id], method: 'cash' })).status).toBe(403);
    expect((await request(app).post('/api/payments').set(as(chef)).send({ orderIds: [o._id], method: 'cash' })).status).toBe(403);
    expect((await request(app).post('/api/payments').send({ orderIds: [o._id], method: 'cash' })).status).toBe(401);
    expect((await request(app).post('/api/payments').set(as(cashier)).send({ orderIds: [o._id], method: 'pay_at_counter' })).status).toBe(400);
    expect((await request(app).post('/api/payments').set(as(cashier)).send({ orderIds: [], method: 'cash' })).status).toBe(400);

    const other = await Restaurant.create({ name: 'Other', slug: 'other5' });
    await Branch.create({ restaurant: other._id, name: 'B', code: 'B5' });
    await User.create({ name: 'O5', email: 'o5@other.local', role: 'owner', restaurant: other._id, passwordHash: await hashPassword('Password@123') });
    const o5 = await loginAs('o5@other.local');
    expect((await request(app).post('/api/payments').set(as(o5)).send({ orderIds: [o._id], method: 'cash' })).status).toBe(404);
    expect((await request(app).get('/api/payments').set(as(o5))).body.data.items).toHaveLength(0);
    expect(await Payment.countDocuments()).toBe(0);
  });

  it('the payments list is paginated and filterable', async () => {
    const tok = await join(tables[0]);
    for (let n = 0; n < 3; n++) { const o = await place(tok, [['Cold Coffee', 1]], 'pay_at_counter'); await request(app).post('/api/payments').set(as(cashier)).send({ orderIds: [o._id], method: n ? 'cash' : 'upi' }); }
    const all = await request(app).get('/api/payments?limit=2').set(as(manager));
    expect(all.body.data.items).toHaveLength(2);
    expect(all.body.data.meta).toMatchObject({ total: 3, pages: 2 });
    expect(all.body.data.items[0].orders[0].orderNo).toBeTruthy();
    expect((await request(app).get('/api/payments?method=upi').set(as(manager))).body.data.items).toHaveLength(1);
    expect((await request(app).get('/api/payments?status=bogus').set(as(manager))).status).toBe(400);
    expect((await request(app).get('/api/payments').set(as(chef))).status).toBe(403);
  });
});

describe('refunds', () => {
  async function paidOnline(names) {
    const tok = await join(tables[0]);
    const o = await place(tok, names);
    await payOnline(tok);
    return { tok, o, p: await Payment.findOne({ status: 'captured' }) };
  }

  it('full refund: books the money back, marks order and payment refunded, issues a credit note', async () => {
    const { o, p } = await paidOnline();
    const r = await request(app).post('/api/refunds').set(as(manager)).send({ paymentId: String(p._id), reason: 'Customer left' });
    expect(r.status).toBe(201);
    expect(r.body.data.refund).toMatchObject({ status: 'processed', amount: p.amount });
    expect(r.body.data.creditNoteIds).toHaveLength(1);
    expect(await Payment.findById(p._id)).toMatchObject({ status: 'refunded', refundedAmount: p.amount });
    expect(await dbOrder(o._id)).toMatchObject({ paymentStatus: 'refunded' });
    expect((await dbOrder(o._id)).totals.refunded).toBe(p.amount);
    const cn = await Invoice.findOne({ type: 'credit_note' });
    expect(cn).toMatchObject({ invoiceNo: 'CN-00001', grandTotal: p.amount, reason: 'Customer left' });
    expect(String(cn.originalInvoice)).toBe(String((await dbOrder(o._id)).invoice));
    // the credit note's parts add up to the refund (tax reversed in proportion)
    const parts = cn.subtotal - cn.discount + (cn.taxTotal - cn.taxIncluded) + cn.tip;
    expect(parts).toBe(cn.grandTotal);
    expect(await Notification.countDocuments({ type: 'refund_processed' })).toBe(1);
    expect((await request(app).post('/api/refunds').set(as(manager)).send({ paymentId: String(p._id), reason: 'again' })).status).toBe(409);
  });

  it('partial refunds add up, never exceed the payment, and the order can still be completed', async () => {
    const { o, p } = await paidOnline();
    const first = await request(app).post('/api/refunds').set(as(manager)).send({ paymentId: String(p._id), amount: 1000, reason: 'Cold coffee was warm' });
    expect(first.status).toBe(201);
    expect(await Payment.findById(p._id)).toMatchObject({ status: 'partially_refunded', refundedAmount: 1000 });
    expect(await dbOrder(o._id)).toMatchObject({ paymentStatus: 'partially_refunded' });
    const tooMuch = await request(app).post('/api/refunds').set(as(manager)).send({ paymentId: String(p._id), amount: p.amount, reason: 'too much' });
    expect(tooMuch.status).toBe(400);
    const rest = await request(app).post('/api/refunds').set(as(manager)).send({ paymentId: String(p._id), amount: p.amount - 1000, reason: 'rest' });
    expect(rest.status).toBe(201);
    expect(await Payment.findById(p._id)).toMatchObject({ status: 'refunded' });
    expect(await Invoice.countDocuments({ type: 'credit_note' })).toBe(2);
    expect(await Invoice.findOne({ invoiceNo: 'CN-00002' })).toBeTruthy();
  });

  it('a partially refunded, served order can still be completed', async () => {
    const { o, p } = await paidOnline();
    await request(app).post('/api/refunds').set(as(manager)).send({ paymentId: String(p._id), amount: 500, reason: 'goodwill' });
    for (const s of ['preparing', 'ready', 'served', 'completed']) {
      const res = await request(app).patch(`/api/orders/${o._id}/status`).set(as(manager)).send({ status: s });
      expect(res.status, s).toBe(200);
    }
  });

  it('two simultaneous refunds of the same money: exactly one succeeds', async () => {
    const { p } = await paidOnline();
    const send = () => request(app).post('/api/refunds').set(as(manager)).send({ paymentId: String(p._id), reason: 'double click' });
    const res = await Promise.all([send(), send(), send()]);
    expect(res.filter((r) => r.status === 201)).toHaveLength(1);
    expect(res.filter((r) => r.status !== 201).every((r) => [400, 409].includes(r.status))).toBe(true);
    expect(await Payment.findById(p._id)).toMatchObject({ refundedAmount: p.amount });
    expect(await Refund.countDocuments({ status: 'processed' })).toBe(1);
    expect(await Invoice.countDocuments({ type: 'credit_note' })).toBe(1);
  });

  it('an Idempotency-Key makes a retried refund a no-op', async () => {
    const { p } = await paidOnline();
    const k = idem();
    const a = await request(app).post('/api/refunds').set(as(manager)).set('Idempotency-Key', k).send({ paymentId: String(p._id), amount: 700, reason: 'retry safe' });
    const b = await request(app).post('/api/refunds').set(as(manager)).set('Idempotency-Key', k).send({ paymentId: String(p._id), amount: 700, reason: 'retry safe' });
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.data.replay).toBe(true);
    expect((await Payment.findById(p._id)).refundedAmount).toBe(700);
  });

  it('cash refunds are recorded without the gateway; a paid order cancelled by staff shows up as money to refund', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok, undefined, 'pay_at_counter');
    const pay = await request(app).post('/api/payments').set(as(cashier)).send({ orderIds: [o._id], method: 'cash' });
    const cancel = await request(app).patch(`/api/orders/${o._id}/status`).set(as(manager)).send({ status: 'cancelled', reason: 'Kitchen ran out' });
    expect(cancel.status).toBe(200);
    let rec = (await request(app).get('/api/payments/reconciliation').set(as(manager))).body.data;
    expect(rec.issues.refundsDue).toEqual([expect.objectContaining({ kind: 'cancelled', orderId: o._id, amount: pay.body.data.payment.amount })]);
    const rf = await request(app).post('/api/refunds').set(as(manager)).send({ paymentId: pay.body.data.payment._id, orderId: o._id, reason: 'Order cancelled' });
    expect(rf.status).toBe(201);
    expect(rf.body.data.refund.provider).toBe('manual');
    expect(await dbOrder(o._id)).toMatchObject({ paymentStatus: 'refunded', status: 'cancelled' });
    rec = (await request(app).get('/api/payments/reconciliation').set(as(manager))).body.data;
    expect(rec.issues.refundsDue).toHaveLength(0);
    expect(rec.totals).toMatchObject({ gross: pay.body.data.payment.amount, refunded: pay.body.data.payment.amount, net: 0 });
  });

  it('refunding one order of a multi-order payment touches only that order', async () => {
    const tok = await join(tables[0]);
    const a = await place(tok, [['Margherita Pizza', 1]], 'pay_after_dining');
    const b = await place(tok, [['Cold Coffee', 1]], 'pay_after_dining');
    const pay = await request(app).post('/api/payments').set(as(cashier)).send({ orderIds: [a._id, b._id], method: 'upi' });
    const ob = await dbOrder(b._id);
    const tooBig = await request(app).post('/api/refunds').set(as(manager)).send({ paymentId: pay.body.data.payment._id, orderId: b._id, amount: ob.totals.grandTotal + 1, reason: 'x y z' });
    expect(tooBig.status).toBe(400);
    const ok = await request(app).post('/api/refunds').set(as(manager)).send({ paymentId: pay.body.data.payment._id, orderId: b._id, reason: 'Coffee not served' });
    expect(ok.status).toBe(201);
    expect(ok.body.data.refund.amount).toBe(ob.totals.grandTotal);
    expect(await dbOrder(a._id)).toMatchObject({ paymentStatus: 'paid' });
    expect(await dbOrder(b._id)).toMatchObject({ paymentStatus: 'refunded' });
  });

  it('is permission checked, validated and tenant isolated', async () => {
    const { p } = await paidOnline();
    const body = { paymentId: String(p._id), amount: 500, reason: 'because' };
    expect((await request(app).post('/api/refunds').set(as(cashier)).send(body)).status).toBe(403);
    expect((await request(app).post('/api/refunds').set(as(waiter)).send(body)).status).toBe(403);
    expect((await request(app).post('/api/refunds').set(as(manager)).send({ ...body, reason: '' })).status).toBe(400);
    expect((await request(app).post('/api/refunds').set(as(manager)).send({ ...body, amount: -5 })).status).toBe(400);
    expect((await request(app).post('/api/refunds').set(as(manager)).send({ ...body, paymentId: 'nope' })).status).toBe(400);
    const other = await Restaurant.create({ name: 'Other', slug: 'other5b' });
    await Branch.create({ restaurant: other._id, name: 'B', code: 'B6' });
    await User.create({ name: 'O6', email: 'o6@other.local', role: 'owner', restaurant: other._id, passwordHash: await hashPassword('Password@123') });
    const o6 = await loginAs('o6@other.local');
    expect((await request(app).post('/api/refunds').set(as(o6)).send(body)).status).toBe(404);
    expect((await Payment.findById(p._id)).refundedAmount).toBe(0);
    const list = await request(app).get('/api/refunds').set(as(manager));
    expect(list.status).toBe(200);
    expect((await request(app).get('/api/refunds').set(as(chef))).status).toBe(403);
  });

  it('is written to the audit log', async () => {
    const { p } = await paidOnline();
    await request(app).post('/api/refunds').set(as(owner)).send({ paymentId: String(p._id), amount: 800, reason: 'audit me' });
    await new Promise((r) => setTimeout(r, 100));
    const log = await request(app).get('/api/users/audit-logs').set(as(owner));
    const actions = (log.body.data?.items || log.body.data || []).map((l) => l.action);
    expect(actions).toContain('refund.create');
  });
});

describe('Razorpay mode (HTTP faked, signatures per Razorpay rules)', () => {
  const KEY = 'rzp_test_unit'; const SECRET = 'key_secret_unit_test'; const WH = 'webhook_secret_unit_test';
  let calls;
  beforeEach(() => {
    env.PAYMENT_GATEWAY = 'razorpay'; env.RAZORPAY_KEY_ID = KEY; env.RAZORPAY_KEY_SECRET = SECRET; env.RAZORPAY_WEBHOOK_SECRET = WH;
    calls = [];
    let refundStatus = 'processed';
    gateway._setHttpForTests(async (url, opts = {}) => {
      const body = opts.body ? JSON.parse(opts.body) : undefined;
      calls.push({ url, method: opts.method || 'GET', body, auth: opts.headers?.Authorization });
      const ok = (data) => ({ ok: true, json: async () => data });
      if (url.endsWith('/orders') && opts.method === 'POST') return ok({ id: `order_${calls.length}ABC`, amount: body.amount, currency: 'INR', receipt: body.receipt });
      if (url.includes('/refund')) {
        if (globalThis.__refundFails) return { ok: false, json: async () => ({ error: { description: 'Refund not allowed' } }) };
        return ok({ id: 'rfnd_real_1', status: globalThis.__refundPending ? 'created' : refundStatus });
      }
      if (url.includes('/payments')) return ok({ items: globalThis.__gatewayPayments || [] });
      return { ok: false, json: async () => ({}) };
    });
    globalThis.__refundFails = false; globalThis.__refundPending = false; globalThis.__gatewayPayments = [];
  });
  const sign = (orderId, paymentId) => crypto.createHmac('sha256', SECRET).update(`${orderId}|${paymentId}`).digest('hex');

  it('creates the gateway order server-side with the Basic-auth key, exposes only the public key id, and verifies Razorpay signatures', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok);
    const i = (await intent(tok)).body.data;
    const total = (await dbOrder(o._id)).totals.grandTotal;
    expect(i).toMatchObject({ provider: 'razorpay', keyId: KEY, amount: total, testMode: false });
    expect(JSON.stringify(i)).not.toContain(SECRET);
    expect(calls[0]).toMatchObject({ method: 'POST', body: { amount: total, currency: 'INR' } });
    expect(calls[0].auth).toBe(`Basic ${Buffer.from(`${KEY}:${SECRET}`).toString('base64')}`);

    expect((await verify(tok, { gatewayOrderId: i.gatewayOrderId, paymentId: 'pay_real_1', signature: 'f'.repeat(64) })).status).toBe(400);
    expect((await mockComplete(tok, i.paymentId)).status).toBe(404); // the test-only endpoint does not exist in real mode
    const v = await verify(tok, { gatewayOrderId: i.gatewayOrderId, paymentId: 'pay_real_1', signature: sign(i.gatewayOrderId, 'pay_real_1') });
    expect(v.status).toBe(200);
    expect(await dbOrder(o._id)).toMatchObject({ paymentStatus: 'paid', status: 'confirmed' });
    // a signature made with the webhook secret is NOT accepted as a payment signature
    const tok2 = await join(tables[1]);
    await place(tok2);
    const i2 = (await intent(tok2)).body.data;
    const wrongKey = crypto.createHmac('sha256', WH).update(`${i2.gatewayOrderId}|pay_real_2`).digest('hex');
    expect((await verify(tok2, { gatewayOrderId: i2.gatewayOrderId, paymentId: 'pay_real_2', signature: wrongKey })).status).toBe(400);
  });

  it('accepts webhooks signed with the webhook secret only', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok);
    const i = (await intent(tok)).body.data;
    const ev = captured(i.gatewayOrderId, 'pay_real_hook', i.amount);
    expect((await sendWebhook(ev, { secret: SECRET })).status).toBe(400); // the API secret is not the webhook secret
    expect((await sendWebhook(ev, { secret: WH })).status).toBe(200);
    expect((await dbOrder(o._id)).paymentStatus).toBe('paid');
  });

  it('refuses every webhook when no webhook secret is configured (fails closed)', async () => {
    delete env.RAZORPAY_WEBHOOK_SECRET;
    const tok = await join(tables[0]);
    await place(tok);
    const i = (await intent(tok)).body.data;
    const ev = captured(i.gatewayOrderId, 'pay_x', i.amount);
    const raw = JSON.stringify(ev);
    const empty = crypto.createHmac('sha256', '').update(raw).digest('hex');
    expect((await request(app).post('/api/webhooks/razorpay').set('Content-Type', 'application/json').set('X-Razorpay-Signature', empty).send(raw)).status).toBe(400);
  });

  it('a gateway error surfaces as 502 and leaves nothing half-created', async () => {
    gateway._setHttpForTests(async () => ({ ok: false, json: async () => ({ error: { description: 'Authentication failed' } }) }));
    const tok = await join(tables[0]);
    await place(tok);
    const r = await intent(tok);
    expect(r.status).toBe(502);
    expect(await Payment.countDocuments()).toBe(0);
    gateway._setHttpForTests(async () => { throw new Error('network down'); });
    expect((await intent(tok)).status).toBe(502);
  });

  it('recovery asks the gateway what happened to an order and credits a paid one', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok);
    const i = (await intent(tok)).body.data;
    globalThis.__gatewayPayments = [{ id: 'pay_found_1', status: 'captured', amount: i.amount, method: 'card' }];
    expect((await recoverPendingPayments(new Date(Date.now() + 10 * 60_000))).recovered).toBe(1);
    expect(await dbOrder(o._id)).toMatchObject({ paymentStatus: 'paid' });
    expect((await Payment.findOne()).gatewayMethod).toBe('card');
  });

  it('a refund the gateway has not finished stays pending until its webhook confirms; a failed one gives the money back to the balance', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok);
    const i = (await intent(tok)).body.data;
    await verify(tok, { gatewayOrderId: i.gatewayOrderId, paymentId: 'pay_real_r', signature: sign(i.gatewayOrderId, 'pay_real_r') });
    const p = await Payment.findOne();

    globalThis.__refundFails = true;
    const failed = await request(app).post('/api/refunds').set(as(manager)).send({ paymentId: String(p._id), amount: 500, reason: 'gateway says no' });
    expect(failed.status).toBe(502);
    expect(await Payment.findById(p._id)).toMatchObject({ refundedAmount: 0, status: 'captured' }); // reservation released
    expect(await Refund.findOne()).toMatchObject({ status: 'failed' });
    expect(await Notification.countDocuments({ type: 'refund_failed' })).toBe(1);

    globalThis.__refundFails = false; globalThis.__refundPending = true;
    const pending = await request(app).post('/api/refunds').set(as(manager)).send({ paymentId: String(p._id), amount: 500, reason: 'slow bank' });
    expect(pending.status).toBe(201);
    expect(pending.body.data.pending).toBe(true);
    expect(pending.body.data.refund.status).toBe('pending');
    expect(calls.at(-1)).toMatchObject({ url: expect.stringContaining('/payments/pay_real_r/refund'), body: expect.objectContaining({ amount: 500 }) });
    expect(await Invoice.countDocuments({ type: 'credit_note' })).toBe(0);
    expect((await Payment.findById(p._id)).refundedAmount).toBe(500); // already reserved, cannot be refunded twice

    const hook = { event: 'refund.processed', payload: { refund: { entity: { id: 'rfnd_real_1', payment_id: 'pay_real_r', status: 'processed' } } } };
    expect((await sendWebhook(hook, { secret: WH })).body.outcome).toBe('processed');
    expect((await sendWebhook(hook, { secret: WH, id: 'evt_other_delivery' })).body.outcome).toBe('duplicate');
    expect(await Refund.findOne({ providerRefundId: 'rfnd_real_1' })).toMatchObject({ status: 'processed' });
    expect(await Invoice.countDocuments({ type: 'credit_note' })).toBe(1);
    expect((await dbOrder(o._id)).paymentStatus).toBe('partially_refunded');
  });

  it('refund.failed from the gateway releases the reserved amount', async () => {
    const tok = await join(tables[0]);
    await place(tok);
    const i = (await intent(tok)).body.data;
    await verify(tok, { gatewayOrderId: i.gatewayOrderId, paymentId: 'pay_real_f', signature: sign(i.gatewayOrderId, 'pay_real_f') });
    const p = await Payment.findOne();
    globalThis.__refundPending = true;
    await request(app).post('/api/refunds').set(as(manager)).send({ paymentId: String(p._id), amount: 900, reason: 'will fail' });
    const r = await sendWebhook({ event: 'refund.failed', payload: { refund: { entity: { id: 'rfnd_real_1', payment_id: 'pay_real_f' } } } }, { secret: WH });
    expect(r.body.outcome).toBe('failed');
    expect(await Payment.findById(p._id)).toMatchObject({ refundedAmount: 0, status: 'captured' });
    expect(await Refund.findOne()).toMatchObject({ status: 'failed' });
  });
});

describe('invoices', () => {
  async function paidInvoice(names, choice = 'pay_at_counter') {
    const tok = await join(tables[0]);
    const o = await place(tok, names, choice, { customerName: 'Asha Rao', customerPhone: '9876543210' });
    await request(app).post('/api/payments').set(as(cashier)).send({ orderIds: [o._id], method: 'upi', reference: 'UPI-REF-1' });
    const inv = await Invoice.findOne({ orders: o._id });
    return { tok, o, inv };
  }

  it('is created automatically with everything an Indian restaurant invoice needs, and numbers are sequential', async () => {
    await Restaurant.updateOne({ _id: ctx.restaurant._id }, { gstin: '29ABCDE1234F1Z5', fssai: '11223344556677', address: { line1: '12 MG Road', city: 'Bengaluru', state: 'Karnataka', pincode: '560001' }, phone: '+91 80 1234 5678' });
    const { o, inv } = await paidInvoice([['Margherita Pizza', 2], ['Cold Coffee', 1]]);
    const order = await dbOrder(o._id);
    expect(inv).toMatchObject({ invoiceNo: 'INV-00001', type: 'invoice', tableNumber: 1, customerName: 'Asha Rao', grandTotal: order.totals.grandTotal, subtotal: order.totals.subtotal });
    expect(inv.seller).toMatchObject({ name: 'Spice Garden', gstin: '29ABCDE1234F1Z5', fssai: '11223344556677' });
    expect(inv.seller.address).toContain('Bengaluru');
    expect(inv.lines.map((l) => l.name)).toEqual(expect.arrayContaining(['Margherita Pizza', 'Cold Coffee']));
    expect(inv.taxes.map((t) => t.name).sort()).toEqual(expect.arrayContaining(['CGST', 'SGST']));
    expect(inv.taxes.every((t) => t.rateBp > 0 && t.amount > 0)).toBe(true); // rates come from settings, not code
    expect(inv.orderNos).toEqual([order.orderNo]);
    const second = await paidInvoice([['French Fries', 1]]);
    expect(second.inv.invoiceNo).toBe('INV-00002');
    const detail = await request(app).get(`/api/invoices/${inv._id}`).set(as(manager));
    expect(detail.body.data.payment).toMatchObject({ status: 'paid', paid: order.totals.grandTotal, due: 0 });
    expect(detail.body.data.payment.payments[0]).toMatchObject({ method: 'UPI', reference: 'UPI-REF-1' });
    expect(detail.body.data.shareToken).toBeUndefined();
  });

  it('uses the configured prefix and counter', async () => {
    const { Settings } = await import('../src/models/index.js');
    await Settings.updateOne({ restaurant: ctx.restaurant._id }, { 'invoice.prefix': 'SG/24', 'invoice.nextNumber': 250 });
    const { inv } = await paidInvoice([['Cold Coffee', 1]]);
    expect(inv.invoiceNo).toBe('SG24-00250');
  });

  it('an order is billed once; staff can bill a whole table together (also before payment)', async () => {
    const tok = await join(tables[0]);
    const a = await place(tok, [['Margherita Pizza', 1]], 'pay_after_dining');
    const b = await place(tok, [['Cold Coffee', 1]], 'pay_after_dining');
    const r = await request(app).post('/api/invoices').set(as(cashier)).send({ orderIds: [a._id, b._id] });
    expect(r.status).toBe(201);
    expect(r.body.data.orders).toHaveLength(2);
    expect(r.body.data.payment).toMatchObject({ status: 'unpaid' });
    expect(r.body.data.payment.due).toBe(r.body.data.grandTotal);
    expect((await request(app).post('/api/invoices').set(as(cashier)).send({ orderIds: [a._id] })).status).toBe(409);
    // paying afterwards does not create a second invoice
    await request(app).post('/api/payments').set(as(cashier)).send({ orderIds: [a._id, b._id], method: 'cash' });
    expect(await Invoice.countDocuments({ type: 'invoice' })).toBe(1);
    expect((await request(app).get(`/api/invoices/${r.body.data._id}`).set(as(cashier))).body.data.payment.status).toBe('paid');
    expect((await request(app).post('/api/invoices').set(as(waiter)).send({ orderIds: [a._id] })).status).toBe(403);
  });

  it('cancelled orders cannot be billed; unknown orders 404', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok, undefined, 'pay_at_counter');
    await request(app).patch(`/api/orders/${o._id}/status`).set(as(manager)).send({ status: 'cancelled', reason: 'test cancel' });
    expect((await request(app).post('/api/invoices').set(as(cashier)).send({ orderIds: [o._id] })).status).toBe(409);
    expect((await request(app).post('/api/invoices').set(as(cashier)).send({ orderIds: ['64b64b64b64b64b64b64b64b'] })).status).toBe(404);
  });

  it('lists invoice history with filters and search', async () => {
    await paidInvoice([['Cold Coffee', 1]]);
    await paidInvoice([['French Fries', 1]]);
    const all = await request(app).get('/api/invoices').set(as(manager));
    expect(all.body.data.items).toHaveLength(2);
    expect(all.body.data.items[0].lines).toBeUndefined();
    expect((await request(app).get('/api/invoices?q=INV-00002').set(as(manager))).body.data.items).toHaveLength(1);
    expect((await request(app).get('/api/invoices?q=asha').set(as(manager))).body.data.items).toHaveLength(2);
    expect((await request(app).get('/api/invoices?type=credit_note').set(as(manager))).body.data.items).toHaveLength(0);
    expect((await request(app).get('/api/invoices?limit=1&page=2').set(as(manager))).body.data.items).toHaveLength(1);
    expect((await request(app).get('/api/invoices').set(as(chef))).status).toBe(403);
    expect((await request(app).get('/api/invoices?q=.*').set(as(manager))).body.data.items).toHaveLength(0); // regex characters are escaped
  });

  it('renders PDFs in A4, 80 mm and 58 mm, cut to the right paper width', async () => {
    const { inv } = await paidInvoice([['Margherita Pizza', 2], ['Cold Coffee', 1], ['French Fries', 2]]);
    const get = (q = '') => request(app).get(`/api/invoices/${inv._id}/pdf${q}`).set(as(cashier)).buffer().parse(binary);
    const width = (buf) => Number(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)/.exec(buf.toString('latin1'))[1]);
    const height = (buf) => Number(/\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)/.exec(buf.toString('latin1'))[2]);
    const a4 = await get();
    expect(a4.status).toBe(200);
    expect(a4.headers['content-type']).toMatch(/application\/pdf/);
    expect(a4.headers['content-disposition']).toContain('inline');
    expect(a4.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(Math.round(width(a4.body))).toBe(595);
    const w80 = await get('?format=80mm&download=1');
    const w58 = await get('?format=58mm');
    expect(Math.abs(width(w80.body) - 226.77)).toBeLessThan(0.5);
    expect(Math.abs(width(w58.body) - 164.41)).toBeLessThan(0.5);
    expect(height(w80.body)).toBeGreaterThan(200);
    expect(height(w80.body)).toBeLessThan(900); // cut to the bill, not a fixed huge page
    expect(w80.headers['content-disposition']).toContain('attachment');
    expect((await request(app).get(`/api/invoices/${inv._id}/pdf?format=a5`).set(as(cashier))).status).toBe(400);
  });

  it('renders a very long bill over several A4 pages and a credit note too', async () => {
    const tok = await join(tables[0]);
    const names = (await MenuItem.find().limit(11).lean()).map((m) => [m.name, 1]);
    const ids = [];
    for (let n = 0; n < 4; n++) ids.push((await place(tok, names, 'pay_after_dining'))._id);
    const r = await request(app).post('/api/invoices').set(as(cashier)).send({ orderIds: ids });
    expect(r.body.data.lines.length).toBeGreaterThan(30);
    const pdf = await request(app).get(`/api/invoices/${r.body.data._id}/pdf`).set(as(cashier)).buffer().parse(binary);
    expect(pdf.status).toBe(200);
    expect((pdf.body.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length).toBeGreaterThan(1);
    await request(app).post('/api/payments').set(as(cashier)).send({ orderIds: ids, method: 'cash' });
    const p = await Payment.findOne();
    await request(app).post('/api/refunds').set(as(manager)).send({ paymentId: String(p._id), amount: 1234, reason: 'Wrong item' });
    const cn = await Invoice.findOne({ type: 'credit_note' });
    const cnPdf = await request(app).get(`/api/invoices/${cn._id}/pdf?format=80mm`).set(as(manager)).buffer().parse(binary);
    expect(cnPdf.status).toBe(200);
    expect(cnPdf.body.subarray(0, 5).toString()).toBe('%PDF-');
  });

  it('emails the invoice as a PDF attachment, to the address staff give', async () => {
    const { inv } = await paidInvoice([['Cold Coffee', 1]]);
    expect((await request(app).post(`/api/invoices/${inv._id}/email`).set(as(cashier)).send({})).status).toBe(400); // no address known
    expect((await request(app).post(`/api/invoices/${inv._id}/email`).set(as(cashier)).send({ to: 'not-an-email' })).status).toBe(400);
    const r = await request(app).post(`/api/invoices/${inv._id}/email`).set(as(cashier)).send({ to: 'Guest@Example.com' });
    expect(r.status).toBe(200);
    expect(outbox.at(-1)).toMatchObject({ to: 'guest@example.com' });
    expect(outbox.at(-1).subject).toContain('INV-00001');
    expect(await Invoice.findById(inv._id)).toMatchObject({ emailedTo: ['guest@example.com'] });
    expect((await request(app).post(`/api/invoices/${inv._id}/email`).set(as(waiter)).send({ to: 'a@b.co' })).status).toBe(403);
  });

  it('shares by an unguessable link (WhatsApp), which works without login and can be revoked', async () => {
    const { inv } = await paidInvoice([['Cold Coffee', 1]]);
    const s = await request(app).post(`/api/invoices/${inv._id}/share`).set(as(cashier));
    expect(s.status).toBe(200);
    expect(s.body.data.url).toMatch(/\/api\/public\/shared-invoices\/[\w-]{20,}\/pdf$/);
    expect(s.body.data.whatsappUrl).toMatch(/^https:\/\/wa\.me\/919876543210\?text=/);
    expect(decodeURIComponent(s.body.data.whatsappUrl)).toContain(s.body.data.url);
    const path = new URL(s.body.data.url).pathname;
    const open = await request(app).get(path).buffer().parse(binary);
    expect(open.status).toBe(200);
    expect(open.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await request(app).post(`/api/invoices/${inv._id}/share`).set(as(cashier))).body.data.url).toBe(s.body.data.url); // stable link
    expect((await request(app).get('/api/public/shared-invoices/short/pdf')).status).toBe(404);
    expect((await request(app).get(`/api/public/shared-invoices/${'x'.repeat(32)}/pdf`)).status).toBe(404);
    expect((await request(app).delete(`/api/invoices/${inv._id}/share`).set(as(cashier))).status).toBe(200);
    expect((await request(app).get(path)).status).toBe(404);
  });

  it("a guest can open their own table's invoices but not another table's", async () => {
    const { tok, inv } = await paidInvoice([['Cold Coffee', 1]]);
    const other = await join(tables[2]);
    const bill = await request(app).get('/api/public/bill').set(G(tok));
    expect(bill.body.data.invoices.map((i) => i.invoiceNo)).toEqual(['INV-00001']);
    const mine = await request(app).get(`/api/public/invoices/${inv._id}/pdf?format=58mm`).set(G(tok)).buffer().parse(binary);
    expect(mine.status).toBe(200);
    expect(mine.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await request(app).get(`/api/public/invoices/${inv._id}/pdf`).set(G(other))).status).toBe(404);
    expect((await request(app).get('/api/public/bill').set(G(other))).body.data.invoices).toHaveLength(0);
  });

  it("another restaurant cannot read, download, email or share this restaurant's invoice", async () => {
    const { inv } = await paidInvoice([['Cold Coffee', 1]]);
    const other = await Restaurant.create({ name: 'Other', slug: 'other5c' });
    await Branch.create({ restaurant: other._id, name: 'B', code: 'B7' });
    await User.create({ name: 'O7', email: 'o7@other.local', role: 'owner', restaurant: other._id, passwordHash: await hashPassword('Password@123') });
    const o7 = await loginAs('o7@other.local');
    for (const [m, p] of [['get', ''], ['get', '/pdf'], ['post', '/email'], ['post', '/share'], ['delete', '/share']]) {
      expect((await request(app)[m](`/api/invoices/${inv._id}${p}`).set(as(o7)).send({ to: 'a@b.co' })).status, `${m} ${p}`).toBe(404);
    }
    expect((await request(app).get('/api/invoices').set(as(o7))).body.data.items).toHaveLength(0);
  });

  it('reflects later refunds on the live invoice view', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok);
    await payOnline(tok);
    await new Promise((r) => setTimeout(r, 150)); // the payment method is learned from the gateway in the background
    const inv = await Invoice.findOne({ orders: o._id });
    const p = await Payment.findOne();
    await request(app).post('/api/refunds').set(as(manager)).send({ paymentId: String(p._id), amount: 2000, reason: 'partial' });
    const d = (await request(app).get(`/api/invoices/${inv._id}`).set(as(manager))).body.data;
    expect(d.payment).toMatchObject({ status: 'partially_refunded', refunded: 2000 });
    expect(d.payment.payments[0].method).toBe('Online (test) - UPI');
    const cn = (await request(app).get('/api/invoices?type=credit_note').set(as(manager))).body.data.items[0];
    expect(cn).toMatchObject({ grandTotal: 2000, invoiceNo: 'CN-00001' });
  });
});

describe('reconciliation', () => {
  it('summarises the day by method, flags stale attempts and can mark payments reconciled', async () => {
    const tok = await join(tables[0]);
    const a = await place(tok, [['Cold Coffee', 1]], 'pay_at_counter');
    await request(app).post('/api/payments').set(as(cashier)).send({ orderIds: [a._id], method: 'cash' });
    const b = await place(tok, [['Margherita Pizza', 1]]);
    await payOnline(tok, { orderIds: [b._id] });
    const c = await place(tok, [['French Fries', 1]]);
    await intent(tok, { orderIds: [c._id] }); // started, never finished
    await Payment.collection.updateOne({ status: 'created' }, { $set: { createdAt: new Date(Date.now() - 3 * 3600_000) } });

    const rec = (await request(app).get('/api/payments/reconciliation').set(as(manager))).body.data;
    const ob = await dbOrder(b._id); const oa = await dbOrder(a._id);
    expect(rec.totals).toMatchObject({ payments: 2, gross: oa.totals.grandTotal + ob.totals.grandTotal, online: ob.totals.grandTotal, offline: oa.totals.grandTotal, refunded: 0, unreconciled: 2 });
    expect(rec.byMethod.map((m) => m.provider).sort()).toEqual(['manual', 'mock']);
    expect(rec.issues.staleOnlineAttempts).toHaveLength(1);
    expect(rec.timezone).toBe('Asia/Kolkata');

    const ids = (await Payment.find({ status: 'captured' })).map((p) => String(p._id));
    expect((await request(app).post('/api/payments/reconcile').set(as(cashier)).send({ ids })).body.data.reconciled).toBe(2);
    expect((await request(app).get('/api/payments/reconciliation').set(as(manager))).body.data.totals.unreconciled).toBe(0);
    expect((await request(app).get('/api/payments/reconciliation?from=2020-01-01&to=2020-01-02').set(as(manager))).body.data.totals.gross).toBe(0);
    expect((await request(app).get('/api/payments/reconciliation?from=bad').set(as(manager))).status).toBe(400);
    expect((await request(app).get('/api/payments/reconciliation').set(as(chef))).status).toBe(403);
  });
});

describe('Phase 5 guard rails', () => {
  it('online payment is unavailable when the gateway is off, and pay_now orders are refused', async () => {
    env.PAYMENT_GATEWAY = 'none';
    const tok = await join(tables[0]);
    const menu = await request(app).get('/api/public/menu').set(G(tok));
    expect(menu.body.data.paymentOptions.find((x) => x.key === 'pay_now')).toMatchObject({ enabled: false });
    const it1 = await MenuItem.findOne({ name: 'Cold Coffee' });
    expect((await request(app).post('/api/public/orders').set(G(tok)).set('Idempotency-Key', idem()).send({ items: [{ menuItem: String(it1._id), quantity: 1 }], paymentChoice: 'pay_now' })).status).toBe(400);
    expect((await intent(tok)).status).toBe(409);
  });

  it('with the gateway on, "pay online" is offered (and flagged as test mode on the test gateway)', async () => {
    const tok = await join(tables[0]);
    const menu = await request(app).get('/api/public/menu').set(G(tok));
    expect(menu.body.data.paymentOptions.find((x) => x.key === 'pay_now')).toMatchObject({ enabled: true, testMode: true });
  });

  it('the restaurant can switch online payment off in settings', async () => {
    const { Settings } = await import('../src/models/index.js');
    await Settings.updateOne({ restaurant: ctx.restaurant._id }, { 'payment.razorpayEnabled': false });
    const tok = await join(tables[0]);
    expect((await request(app).get('/api/public/menu').set(G(tok))).body.data.paymentOptions.find((x) => x.key === 'pay_now').enabled).toBe(false);
  });

  it('a prepaid order that requires staff acceptance is held after payment until staff accept it', async () => {
    const { Settings } = await import('../src/models/index.js');
    await Settings.updateOne({ restaurant: ctx.restaurant._id }, { 'orders.autoAccept': false });
    const tok = await join(tables[0]);
    const o = await place(tok);
    await payOnline(tok);
    expect(await dbOrder(o._id)).toMatchObject({ paymentStatus: 'paid', status: 'placed' });
    expect(await KitchenTicket.countDocuments()).toBe(0);
    const accept = await request(app).patch(`/api/orders/${o._id}/status`).set(as(manager)).send({ status: 'confirmed' });
    expect(accept.status).toBe(200);
    expect(await KitchenTicket.countDocuments()).toBeGreaterThan(0);
  });

  it('a guest cannot cancel an order once money was taken for it', async () => {
    const tok = await join(tables[0]);
    const o = await place(tok);
    await payOnline(tok);
    expect((await request(app).post(`/api/public/orders/${o._id}/cancel`).set(G(tok)).send({})).status).toBe(409);
  });

  it('never exposes secrets or internal gateway fields to the browser', async () => {
    env.PAYMENT_GATEWAY = 'razorpay'; env.RAZORPAY_KEY_ID = 'rzp_test_pub'; env.RAZORPAY_KEY_SECRET = 'super_secret_value_123'; env.RAZORPAY_WEBHOOK_SECRET = 'webhook_secret_value_456';
    gateway._setHttpForTests(async (url, opts) => ({ ok: true, json: async () => ({ id: 'order_pub1', amount: JSON.parse(opts.body).amount, currency: 'INR' }) }));
    const tok = await join(tables[0]);
    await place(tok);
    const i = await intent(tok);
    const bill = await request(app).get('/api/public/bill').set(G(tok));
    for (const body of [JSON.stringify(i.body), JSON.stringify(bill.body)]) {
      expect(body).not.toContain('super_secret_value_123');
      expect(body).not.toContain('webhook_secret_value_456');
    }
  });
});

describe('real-time payment events', () => {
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

  it('staff and the paying table are told instantly; the kitchen gets the ticket only after payment; other tables and restaurants hear nothing', async () => {
    const tok = await join(tables[0]);
    const otherTok = await join(tables[1]);
    const staff = await connect({ token: cashier.token });
    const kitchen = await connect({ token: chef.token });
    const guest = await connect({ tableToken: tok });
    const bystander = await connect({ tableToken: otherTok });
    const heardByStranger = [];
    for (const ev of ['payment:success', 'payment:failed']) bystander.on(ev, (e) => heardByStranger.push(e));
    const tickets = [];
    kitchen.on('ticket:created', (e) => tickets.push(e));

    await place(tok);
    await new Promise((r) => setTimeout(r, 300));
    expect(tickets).toHaveLength(0);

    const staffHears = waitFor(staff, 'payment:success');
    const guestHears = waitFor(guest, 'payment:success');
    const kitchenHears = waitFor(kitchen, 'ticket:created');
    await payOnline(tok);
    const [s, g, k] = await Promise.all([staffHears, guestHears, kitchenHears]);
    expect(s).toMatchObject({ status: 'captured', tableNumber: 1 });
    expect(g.eventId).toBe(s.eventId);
    expect(k.ticket.tableNumber).toBe(1);
    await new Promise((r) => setTimeout(r, 300));
    expect(heardByStranger).toHaveLength(0);
    [staff, kitchen, guest, bystander].forEach((c) => c.close());
  });

  it('a failed payment is announced to staff', async () => {
    const tok = await join(tables[0]);
    const staff = await connect({ token: manager.token });
    await place(tok);
    const i = (await intent(tok)).body.data;
    const heard = waitFor(staff, 'payment:failed');
    await sendWebhook({ event: 'payment.failed', payload: { payment: { entity: { id: 'pay_sock', order_id: i.gatewayOrderId, error_description: 'Card declined' } } } });
    expect(await heard).toMatchObject({ status: 'failed', reason: 'Card declined' });
    staff.close();
  });
});
