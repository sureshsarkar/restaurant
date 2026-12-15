import { ROLES, TABLE_STATUS } from '@rms/shared';
import { ServiceRequest, Table, TableSession, Notification } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { tenantFilter } from '../utils/scope.js';
import { resolveBranch } from './scope.service.js';
import { emitBranch } from './realtime.service.js';
import { notifyBranch } from './notification.service.js';
import { syncTableStatus } from './tableStatus.service.js';

const LABEL = { waiter: 'Waiter requested', water: 'Water requested', bill: 'Bill requested', assistance: 'Assistance requested', cleaning: 'Table needs cleaning' };
const REMIND_AFTER_MS = 60_000;

export const requestView = (r) => ({
  _id: r._id, kind: r.kind, label: LABEL[r.kind], status: r.status, source: r.source, table: r.table?._id ?? r.table, tableNumber: r.tableNumber,
  tableSession: r.tableSession, createdAt: r.createdAt, updatedAt: r.updatedAt, reminders: r.reminders || 0, acknowledgedAt: r.acknowledgedAt, doneAt: r.doneAt,
  acknowledgedBy: r.acknowledgedBy?.name ?? undefined,
});

/**
 * Opens a request for staff at a table (a guest pressing a button, or a waiter asking on the table's behalf).
 * One live request per kind per table: pressing again within a minute is refused, later it re-alerts the staff.
 */
export async function createRequest({ table, session, kind, source = 'guest', user }) {
  const restaurant = table.restaurant._id ?? table.restaurant;
  const branch = table.branch._id ?? table.branch;
  const live = await ServiceRequest.findOne({ table: table._id, kind, status: { $in: ['open', 'acknowledged'] } });
  let request;
  let reminded = false;
  if (live) {
    if (Date.now() - live.updatedAt.getTime() < REMIND_AFTER_MS) throw ApiError.tooMany('We have already notified the staff. Please wait a moment.');
    live.reminders = (live.reminders || 0) + 1;
    live.status = 'open';
    live.acknowledgedBy = undefined; live.acknowledgedAt = undefined;
    await live.save();
    request = live; reminded = true;
  } else {
    try {
      request = await ServiceRequest.create({ restaurant, branch, table: table._id, tableNumber: table.number, tableSession: session?._id, kind, source, requestedBy: user?._id });
    } catch (err) {
      if (err.code === 11000) throw ApiError.tooMany('We have already notified the staff. Please wait a moment.');
      throw err;
    }
  }

  if (kind === 'bill' && session) {
    await TableSession.updateOne({ _id: session._id, billRequestedAt: { $exists: false } }, { billRequestedAt: new Date() });
    await syncTableStatus(table._id); // purple, even when the guests have only just scanned and nothing is ordered yet
    emitBranch(branch, 'table:updated', { id: table._id });
  }
  const isBill = kind === 'bill';
  const n = await notifyBranch({
    restaurant, branch, type: isBill ? 'bill_requested' : 'waiter_requested',
    title: `${LABEL[kind]} - Table ${table.number}`, message: reminded ? `${LABEL[kind]} (reminder)` : LABEL[kind],
    audienceRoles: [ROLES.WAITER, ROLES.MANAGER, ROLES.OWNER, ROLES.CASHIER],
    audienceUser: !isBill && table.assignedWaiter ? table.assignedWaiter : undefined,
    payload: { kind, session: session ? String(session._id) : undefined, tableNumber: table.number, requestId: String(request._id) },
  });
  emitBranch(branch, isBill ? 'bill:requested' : 'waiter:requested', { id: n?._id, requestId: request._id, kind, tableNumber: table.number, reminded, at: new Date().toISOString() });
  emitBranch(branch, 'request:updated', { requestId: request._id, status: request.status });
  return request;
}

export async function listRequests(user, q) {
  const branch = await resolveBranch(user, q.branch);
  const filter = { branch: branch._id };
  filter.status = q.status ? { $in: q.status.split(',') } : { $in: ['open', 'acknowledged'] };
  const list = await ServiceRequest.find(filter).sort({ createdAt: 1 }).limit(200).populate('acknowledgedBy', 'name').lean();
  return list.map(requestView);
}

async function loadRequest(user, id) {
  const r = await ServiceRequest.findOne({ _id: id, ...tenantFilter(user) });
  if (!r) throw ApiError.notFound('Request not found');
  return r;
}

/** open -> acknowledged ("on my way") -> done. Completing is idempotent. */
export async function updateRequest(user, id, status) {
  const r = await loadRequest(user, id);
  if (r.status === status) return requestView(r);
  if (r.status === 'done') throw ApiError.conflict('This request is already completed');
  if (status === 'acknowledged' && r.status !== 'open') return requestView(r);
  r.status = status;
  const now = new Date();
  if (status === 'acknowledged') { r.acknowledgedBy = user._id; r.acknowledgedAt = now; }
  if (status === 'done') { r.doneBy = user._id; r.doneAt = now; if (!r.acknowledgedBy) { r.acknowledgedBy = user._id; r.acknowledgedAt = now; } }
  await r.save();
  await r.populate('acknowledgedBy', 'name');
  emitBranch(r.branch, 'request:updated', { requestId: r._id, status: r.status, by: String(user._id) });
  return requestView(r);
}

/** Completes every live request of a table (used when its dining session closes). */
export async function completeTableRequests(tableId, by) {
  const live = await ServiceRequest.find({ table: tableId, status: { $in: ['open', 'acknowledged'] } });
  for (const r of live) {
    r.status = 'done'; r.doneAt = new Date(); r.doneBy = by;
    await r.save();
    emitBranch(r.branch, 'request:updated', { requestId: r._id, status: 'done' });
  }
}

// ---------------------------------------------------------------------------------------------
// In-app notifications for the signed-in staff member
// ---------------------------------------------------------------------------------------------
/**
 * Visible when addressed to me, or to my role. A notification aimed at one particular waiter (their table's food is ready)
 * is hidden from the other waiters; managers and owners still see everything addressed to their role.
 */
function audienceFilter(user) {
  return {
    $or: [
      { audienceUser: user._id },
      { audienceRoles: user.role, audienceUser: null },
      ...(user.role === ROLES.WAITER ? [] : [{ audienceRoles: user.role }]),
    ],
  };
}

export async function listNotifications(user, q) {
  const filter = { ...tenantFilter(user), ...audienceFilter(user) };
  if (q.branch) filter.branch = q.branch;
  const limit = Math.min(Number(q.limit) || 30, 100);
  const [items, unread] = await Promise.all([
    Notification.find(filter).sort({ createdAt: -1 }).limit(limit).lean(),
    Notification.countDocuments({ ...filter, readBy: { $ne: user._id } }),
  ]);
  return { unread, items: items.map((n) => ({ _id: n._id, type: n.type, title: n.title, message: n.message, payload: n.payload, createdAt: n.createdAt, read: (n.readBy || []).some((id) => String(id) === String(user._id)) })) };
}

export async function markNotificationsRead(user, ids) {
  const filter = { ...tenantFilter(user), ...audienceFilter(user), readBy: { $ne: user._id } };
  if (ids?.length) filter._id = { $in: ids };
  const r = await Notification.updateMany(filter, { $addToSet: { readBy: user._id } });
  return { updated: r.modifiedCount };
}

export { syncTableStatus };
