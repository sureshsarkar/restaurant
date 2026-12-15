import PDFDocument from 'pdfkit';
import { KitchenTicket, Order, OrderItem, Restaurant, Settings } from '../models/index.js';
import { ORDER_STATUS } from '@rms/shared';
import { ApiError } from '../utils/ApiError.js';
import { canAccessBranch, tenantFilter } from '../utils/scope.js';
import { resolveBranch } from './scope.service.js';
import { advanceOrderFromTickets, broadcast, notifyFoodReady, withTxn } from './order.service.js';
import { emitTicketsForOrder, ticketView } from './kitchen.events.js';
import { emitBranch } from './realtime.service.js';
import crypto from 'node:crypto';

const ACTIVE = ['new', 'preparing', 'ready'];
// Station staff can start, finish, or take back a status; serving is the waiter's order-level action.
const NEXT = { new: ['preparing', 'ready'], preparing: ['ready', 'new'], ready: ['preparing'] };
const ITEM_STATUS = { new: 'placed', preparing: 'preparing', ready: 'ready' };

const DEFAULTS = { stations: [{ key: 'main', name: 'Main Kitchen' }], orders: { delayedAfterMin: 25 }, voice: { enabled: true, language: 'en', volume: 1 } };

/** Everything the kitchen screen needs: the live board, the station list, alert defaults and the server clock. */
export async function board(user, q) {
  const branch = await resolveBranch(user, q.branch);
  const filter = { branch: branch._id, status: { $in: q.status ? q.status.split(',') : ACTIVE } };
  if (q.station) filter.station = q.station;
  const [tickets, last, settings] = await Promise.all([
    KitchenTicket.find(filter).sort({ seq: 1 }).limit(300).lean(),
    KitchenTicket.findOne({ branch: branch._id }).sort({ seq: -1 }).select('seq').lean(),
    Settings.findOne({ restaurant: branch.restaurant }).lean(),
  ]);
  const orders = await Order.find({ _id: { $in: tickets.map((t) => t.order) } }).lean();
  const byId = new Map(orders.map((o) => [String(o._id), o]));
  const cfg = settings || DEFAULTS;
  return {
    branch: { _id: branch._id, name: branch.name },
    tickets: tickets.filter((t) => byId.has(String(t.order))).map((t) => ticketView(t, byId.get(String(t.order)))),
    maxSeq: last?.seq || 0,
    stations: cfg.stations?.length ? cfg.stations : DEFAULTS.stations,
    delayedAfterMin: cfg.orders?.delayedAfterMin ?? 25,
    voice: { enabled: cfg.voice?.enabled ?? true, language: cfg.voice?.language ?? 'en', volume: cfg.voice?.volume ?? 1 },
    serverTime: new Date().toISOString(),
  };
}

async function loadTicket(user, id) {
  const ticket = await KitchenTicket.findOne({ _id: id, ...tenantFilter(user) });
  if (!ticket || !canAccessBranch(user, ticket.branch)) throw ApiError.notFound('Ticket not found');
  return ticket;
}

export async function setTicketStatus(user, id, to) {
  const ticket = await loadTicket(user, id);
  if (ticket.status === to) return { ticket: await viewOf(ticket._id), changed: false };
  if (!NEXT[ticket.status]?.includes(to)) throw ApiError.conflict(`Cannot change a ticket from "${ticket.status}" to "${to}"`);
  const order = await Order.findById(ticket.order).lean();
  if (![ORDER_STATUS.CONFIRMED, ORDER_STATUS.PREPARING, ORDER_STATUS.READY].includes(order?.status)) throw ApiError.conflict('This order is no longer in the kitchen');

  let change = null;
  await withTxn(async (s) => {
    const fresh = await KitchenTicket.findById(ticket._id).session(s);
    if (!NEXT[fresh.status]?.includes(to)) throw ApiError.conflict(`Ticket is already "${fresh.status}"`);
    const now = new Date();
    fresh.status = to;
    if (to === 'preparing') { fresh.startedAt ??= now; fresh.readyAt = undefined; }
    if (to === 'ready') { fresh.startedAt ??= now; fresh.readyAt = now; }
    if (to === 'new') { fresh.startedAt = undefined; fresh.readyAt = undefined; }
    await fresh.save({ session: s });
    await OrderItem.updateMany({ _id: { $in: fresh.items.map((i) => i.orderItem).filter(Boolean) } }, { status: ITEM_STATUS[to] }, { session: s });
    change = await advanceOrderFromTickets(fresh.order, s, user._id);
  });

  const view = await viewOf(ticket._id);
  emitBranch(ticket.branch, 'ticket:updated', { eventId: crypto.randomUUID(), ticket: view, at: new Date().toISOString() });
  if (change) {
    const o = await Order.findById(change.orderId);
    broadcast(o, `order:${change.to}`);
    broadcast(o, 'order:updated');
    if (change.to === ORDER_STATUS.READY) notifyFoodReady(o).catch(() => {});
    // sibling tickets carry the order status too; keep every screen in step
    emitTicketsForOrder(o._id, 'ticket:updated').catch(() => {});
  }
  return { ticket: view, changed: true, order: change };
}

async function viewOf(ticketId) {
  const t = await KitchenTicket.findById(ticketId).lean();
  const o = await Order.findById(t.order).lean();
  return ticketView(t, o);
}

export async function setPriority(user, id, priority) {
  const ticket = await loadTicket(user, id);
  const order = await Order.findOneAndUpdate({ _id: ticket.order, status: { $in: [ORDER_STATUS.CONFIRMED, ORDER_STATUS.PREPARING, ORDER_STATUS.READY] } }, { priority }, { returnDocument: 'after' });
  if (!order) throw ApiError.conflict('This order is no longer in the kitchen');
  emitTicketsForOrder(order._id, 'ticket:updated').catch(() => {});
  return { orderId: order._id, priority };
}

// ---------------------------------------------------------------------------------------------
// Kitchen Order Ticket (80 mm thermal-style PDF)
// ---------------------------------------------------------------------------------------------
const MM = 72 / 25.4;
const ist = (d) => new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }).format(d);
const clean = (s) => String(s ?? '').replace(/[^\x20-\x7E\u00A0-\u00FF]/g, '?'); // built-in PDF fonts cannot draw Devanagari

export async function kotPdf(user, id) {
  const ticket = await loadTicket(user, id);
  const order = await Order.findById(ticket.order).lean();
  const restaurant = await Restaurant.findById(ticket.restaurant).select('name').lean();
  const width = 80 * MM; const pad = 8;
  const lines = ticket.items.reduce((n, i) => n + 1 + (i.size || i.addOns?.length ? 1 : 0) + (i.notes ? 1 : 0), 0);
  const height = 120 + lines * 24 + (order.specialInstructions ? 40 : 0);
  const doc = new PDFDocument({ size: [width, height], margin: pad, info: { Title: `KOT #${order.orderNo} ${ticket.station}` } });
  const inner = width - pad * 2;
  doc.font('Helvetica-Bold').fontSize(11).text(clean(restaurant?.name || 'Kitchen'), { align: 'center', width: inner });
  doc.fontSize(9).font('Helvetica').text('KITCHEN ORDER TICKET', { align: 'center', width: inner });
  doc.moveDown(0.3).font('Helvetica-Bold').fontSize(16).text(ticket.tableNumber != null ? `TABLE ${ticket.tableNumber}` : String(order.type || "order").toUpperCase(), { align: 'center', width: inner });
  doc.font('Helvetica').fontSize(8).text(`Order #${order.orderNo}  |  ${ticket.station.toUpperCase()}  |  KOT ${ticket.seq}`, { align: 'center', width: inner });
  doc.text(ist(new Date(ticket.createdAt)), { align: 'center', width: inner });
  if (order.priority && order.priority !== 'normal') doc.font('Helvetica-Bold').text(`PRIORITY: ${order.priority.toUpperCase()}`, { align: 'center', width: inner });
  const rule = () => { doc.moveTo(pad, doc.y + 3).lineTo(width - pad, doc.y + 3).dash(2, { space: 2 }).stroke().undash(); doc.moveDown(0.6); };
  rule();
  for (const i of ticket.items) {
    doc.font('Helvetica-Bold').fontSize(11).text(`${i.quantity} x ${clean(i.name)}`, { width: inner });
    const sub = [i.size, ...(i.addOns || [])].filter(Boolean).join(', ');
    if (sub) doc.font('Helvetica').fontSize(8).text(`  ${clean(sub)}`, { width: inner });
    if (i.notes) doc.font('Helvetica-Oblique').fontSize(8).text(`  NOTE: ${clean(i.notes)}`, { width: inner });
    doc.moveDown(0.2);
  }
  if (order.specialInstructions) { rule(); doc.font('Helvetica-Bold').fontSize(9).text(`INSTRUCTIONS: ${clean(order.specialInstructions)}`, { width: inner }); }
  await KitchenTicket.updateOne({ _id: ticket._id }, { $inc: { printedCount: 1 } });
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (c) => chunks.push(c)); doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject);
    doc.end();
  });
}
