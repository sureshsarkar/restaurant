import { ORDER_STATUS, TABLE_STATUS } from '@rms/shared';
import { Order, Table, TableSession } from '../models/index.js';
import { emitBranch } from './realtime.service.js';

/**
 * Recomputes the colour of a table that has a live dining session from what is actually happening at it:
 * bill asked for -> purple, food in the kitchen or waiting to be served -> blue, otherwise red.
 * Tables without a session keep the status staff set (available / reserved / cleaning), so this never overrides them.
 */
export async function syncTableStatus(tableId, { dbSession } = {}) {
  const table = await Table.findById(tableId).session(dbSession || null);
  if (!table || table.mergedInto) return null;
  const sess = await TableSession.findOne({ table: table._id, status: 'active' }).session(dbSession || null);
  if (!sess) return null;
  const cooking = await Order.exists({ tableSession: sess._id, status: { $in: [ORDER_STATUS.CONFIRMED, ORDER_STATUS.PREPARING, ORDER_STATUS.READY] } }).session(dbSession || null);
  const next = sess.billRequestedAt ? TABLE_STATUS.BILL_REQUESTED : cooking ? TABLE_STATUS.PREPARING : TABLE_STATUS.OCCUPIED;
  if (table.status !== next || table.unavailableReason) {
    table.status = next;
    table.unavailableReason = undefined;
    await table.save({ session: dbSession || null });
    emitBranch(table.branch, 'table:updated', { id: table._id, status: next });
  }
  return next;
}
