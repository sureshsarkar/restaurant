import crypto from 'node:crypto';
import { KitchenTicket, Order } from '../models/index.js';
import { getIo } from '../sockets/index.js';
import { emitBranch } from './realtime.service.js';

/** The shape the kitchen display (and KOT) consume. Money and customer details are deliberately left out. */
export function ticketView(t, o) {
  return {
    _id: t._id, orderId: o._id, orderNo: o.orderNo, station: t.station, tableNumber: t.tableNumber, seq: t.seq,
    status: t.status, orderStatus: o.status, priority: o.priority || 'normal', orderType: o.type,
    items: t.items.map((i) => ({ name: i.name, nameHi: i.nameHi, quantity: i.quantity, size: i.size, addOns: i.addOns || [], notes: i.notes })),
    specialInstructions: o.specialInstructions, paymentStatus: o.paymentStatus, paymentChoice: o.paymentChoice,
    createdAt: t.createdAt, releasedAt: o.releasedToKitchenAt || t.createdAt, startedAt: t.startedAt, readyAt: t.readyAt,
    estimatedReadyAt: o.estimatedReadyAt, delayed: Boolean(o.delayedNotifiedAt), printedCount: t.printedCount || 0,
  };
}

/** Pushes the current state of every ticket of an order to the branch (one event per ticket, each with an id for de-duplication). */
export async function emitTicketsForOrder(orderId, event = 'ticket:updated') {
  if (!getIo()) return;
  const order = await Order.findById(orderId).lean();
  if (!order) return;
  const tickets = await KitchenTicket.find({ order: orderId }).sort({ seq: 1 }).lean();
  for (const t of tickets) emitBranch(order.branch, event, { eventId: crypto.randomUUID(), ticket: ticketView(t, order), at: new Date().toISOString() });
}
