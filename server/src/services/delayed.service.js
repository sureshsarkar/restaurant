import { Order, Settings, Table } from '../models/index.js';
import { ORDER_STATUS } from '@rms/shared';
import { logger } from '../config/logger.js';
import { emitTicketsForOrder } from './kitchen.events.js';
import { notifyBranch } from './notification.service.js';
import { emitBranch } from './realtime.service.js';
import crypto from 'node:crypto';

const DEFAULT_MIN = 25;

/**
 * Fires one "delayed order" alert per order once it has been in the kitchen longer than the restaurant's threshold.
 * The flag is set atomically, so several server instances (or an overlapping run) never alert twice.
 */
export async function checkDelayedOrders(now = new Date()) {
  const candidates = await Order.find({
    status: { $in: [ORDER_STATUS.CONFIRMED, ORDER_STATUS.PREPARING] },
    releasedToKitchenAt: { $lte: new Date(now.getTime() - 60_000) },
    delayedNotifiedAt: null,
  }).limit(300).lean();
  if (!candidates.length) return 0;

  const settings = await Settings.find({ restaurant: { $in: [...new Set(candidates.map((o) => String(o.restaurant)))] } }).select('restaurant orders.delayedAfterMin').lean();
  const minutes = new Map(settings.map((s) => [String(s.restaurant), s.orders?.delayedAfterMin ?? DEFAULT_MIN]));

  let fired = 0;
  for (const o of candidates) {
    const limit = minutes.get(String(o.restaurant)) ?? DEFAULT_MIN;
    const waited = Math.floor((now - o.releasedToKitchenAt) / 60_000);
    if (waited < limit) continue;
    const claimed = await Order.updateOne({ _id: o._id, delayedNotifiedAt: null }, { delayedNotifiedAt: now });
    if (!claimed.modifiedCount) continue;
    fired += 1;
    const table = await Table.findById(o.table).select('number').lean();
    const payload = { orderId: o._id, orderNo: o.orderNo, tableNumber: table?.number, orderType: o.type, waitedMin: waited };
    emitBranch(o.branch, 'order:delayed', { eventId: crypto.randomUUID(), ...payload, at: now.toISOString() });
    await notifyBranch({
      restaurant: o.restaurant, branch: o.branch, type: 'delayed_order', title: table ? `Delayed order - Table ${table.number}` : `Delayed order - ${o.type} #${o.orderNo}`,
      message: `Order #${o.orderNo} has been waiting ${waited} min`, audienceRoles: ['manager', 'owner', 'kitchen', 'waiter'], payload,
    });
    emitTicketsForOrder(o._id, 'ticket:updated').catch(() => {});
  }
  return fired;
}

export function startDelayedOrderJob(intervalMs = 60_000) {
  const t = setInterval(() => checkDelayedOrders().catch((err) => logger.error({ err }, 'delayed-order check failed')), intervalMs);
  t.unref();
  return t;
}
