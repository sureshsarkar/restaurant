import { ORDER_STATUS, PAYMENT_STATUS, ROLES, TABLE_STATUS } from '@rms/shared';
import { KitchenTicket, Order, Reservation, ServiceRequest, Table, TableSession, User } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { tenantFilter } from '../utils/scope.js';
import { resolveBranch } from './scope.service.js';
import { emitBranch } from './realtime.service.js';
import { emitTo, rooms } from '../sockets/index.js';
import { withTxn } from './order.service.js';
import { emitTicketsForOrder } from './kitchen.events.js';
import { completeTableRequests, createRequest, requestView } from './serviceRequest.service.js';
import { syncTableStatus } from './tableStatus.service.js';
import { upcomingByTable } from './reservation.service.js';

const outstanding = (o) => Math.max(0, (o.totals?.grandTotal || 0) - (o.totals?.paid || 0));
const LIVE = [ORDER_STATUS.PLACED, ORDER_STATUS.CONFIRMED, ORDER_STATUS.PREPARING, ORDER_STATUS.READY];

async function loadTable(user, id) {
  const t = await Table.findOne({ _id: id, ...tenantFilter(user) });
  if (!t) throw ApiError.notFound('Table not found');
  return t;
}

// ---------------------------------------------------------------------------------------------
// Floor view
// ---------------------------------------------------------------------------------------------
/** Everything the floor plan and the waiter screen need about every table of a branch, in one round trip. */
export async function floorView(user, { branch }) {
  const b = await resolveBranch(user, branch);
  const [tables, sessions] = await Promise.all([
    Table.find({ branch: b._id, isActive: true }).sort({ number: 1 }).populate('assignedWaiter', 'name').lean(),
    TableSession.find({ branch: b._id, status: 'active' }).populate('waiter', 'name').lean(),
  ]);
  const orders = sessions.length ? await Order.find({ tableSession: { $in: sessions.map((s) => s._id) }, status: { $ne: ORDER_STATUS.CANCELLED } }).select('tableSession status totals orderNo createdAt readyAt').lean() : [];
  const requests = await ServiceRequest.find({ branch: b._id, status: { $in: ['open', 'acknowledged'] } }).lean();
  const upcoming = await upcomingByTable(b._id, b.restaurant);

  const byTable = new Map(tables.map((t) => [String(t._id), t]));
  const secondariesOf = new Map();
  for (const t of tables) if (t.mergedInto) (secondariesOf.get(String(t.mergedInto)) || secondariesOf.set(String(t.mergedInto), []).get(String(t.mergedInto))).push(t);
  const sessionOf = new Map(sessions.map((s) => [String(s.table), s]));
  const ordersOf = new Map();
  for (const o of orders) (ordersOf.get(String(o.tableSession)) || ordersOf.set(String(o.tableSession), []).get(String(o.tableSession))).push(o);
  const reqOf = new Map();
  for (const r of requests) (reqOf.get(String(r.table)) || reqOf.set(String(r.table), []).get(String(r.table))).push(r);

  return tables.map((t) => {
    const primary = t.mergedInto ? byTable.get(String(t.mergedInto)) : null;
    const owner = primary || t; // the table that owns the dining session
    const s = sessionOf.get(String(owner._id));
    const os = s ? ordersOf.get(String(s._id)) || [] : [];
    const total = os.reduce((a, o) => a + (o.totals?.grandTotal || 0), 0);
    const paid = os.reduce((a, o) => a + Math.min(o.totals?.paid || 0, o.totals?.grandTotal || 0), 0);
    let status = t.mergedInto && primary ? primary.status : t.status;
    const booked = upcoming.get(String(t._id));
    if (booked && status === TABLE_STATUS.AVAILABLE) status = TABLE_STATUS.RESERVED; // a booking is about to arrive (display only)
    return {
      _id: t._id, number: t.number, label: t.label, area: t.area, capacity: t.capacity, position: t.position, status,
      unavailableReason: t.unavailableReason, assignedWaiter: t.assignedWaiter ? { _id: t.assignedWaiter._id, name: t.assignedWaiter.name } : null,
      mergedInto: t.mergedInto ? { _id: t.mergedInto, number: primary?.number } : null,
      mergedWith: (secondariesOf.get(String(t._id)) || []).map((x) => ({ _id: x._id, number: x.number, capacity: x.capacity })),
      groupCapacity: t.capacity + (secondariesOf.get(String(t._id)) || []).reduce((a, x) => a + x.capacity, 0),
      session: s ? {
        _id: s._id, startedAt: s.startedAt, guests: s.guests, waiter: s.waiter ? { _id: s.waiter._id, name: s.waiter.name } : null, billRequestedAt: s.billRequestedAt,
        orders: os.length, total, paid, due: os.reduce((a, o) => a + outstanding(o), 0),
        cooking: os.filter((o) => [ORDER_STATUS.CONFIRMED, ORDER_STATUS.PREPARING].includes(o.status)).length,
        ready: os.filter((o) => o.status === ORDER_STATUS.READY).length,
        unserved: os.filter((o) => LIVE.includes(o.status)).length,
      } : null,
      reservation: booked || null,
      requests: (reqOf.get(String(owner._id)) || []).map(requestView),
    };
  });
}

/** The live orders of one table: the drawer on the floor plan and the waiter's table screen. */
export async function tableDetail(user, id) {
  const t = await loadTable(user, id);
  const ownerId = t.mergedInto || t._id;
  const session = await TableSession.findOne({ table: ownerId, status: 'active' }).lean();
  const orders = session ? await Order.find({ tableSession: session._id, status: { $ne: ORDER_STATUS.CANCELLED } }).sort({ createdAt: 1 }).lean() : [];
  return { table: { _id: t._id, number: t.number, status: t.status }, session, orders: orders.map((o) => ({ _id: o._id, orderNo: o.orderNo, status: o.status, paymentStatus: o.paymentStatus, totals: o.totals, createdAt: o.createdAt, type: o.type })) };
}

// ---------------------------------------------------------------------------------------------
// Dining session lifecycle
// ---------------------------------------------------------------------------------------------
async function activeSession(table) {
  const s = await TableSession.findOne({ table: table.mergedInto || table._id, status: 'active' });
  return s;
}

/** Starts (or returns) the dining session for a table so staff can take an order for guests who never scanned a QR. */
export async function ensureSession(table, { waiterId } = {}) {
  const owner = table.mergedInto ? await Table.findById(table.mergedInto) : table;
  let s = await TableSession.findOne({ table: owner._id, status: 'active' });
  if (s) return { session: s, table: owner };
  if (!owner.isActive) throw ApiError.conflict('This table is not in use');
  if (owner.status === TABLE_STATUS.UNAVAILABLE) throw ApiError.conflict('This table is unavailable (cleaning or out of service)');
  try {
    s = await TableSession.create({ restaurant: owner.restaurant, branch: owner.branch, table: owner._id, qrVersion: 1, waiter: waiterId || owner.assignedWaiter });
    emitBranch(owner.branch, 'table:updated', { id: owner._id });
  } catch (err) {
    if (err.code !== 11000) throw err;
    s = await TableSession.findOne({ table: owner._id, status: 'active' });
  }
  return { session: s, table: owner };
}

/**
 * Closes a table after the final settlement: every order must be served and paid. Served orders are marked completed,
 * guests' phones stop ordering (their token no longer matches a live session), merged tables are released and the table
 * goes grey for cleaning. A table where nobody ordered anything simply becomes available again.
 */
export async function closeSession(user, tableId, { note } = {}) {
  const table = await loadTable(user, tableId);
  const owner = table.mergedInto ? await Table.findById(table.mergedInto) : table;
  const session = await TableSession.findOne({ table: owner._id, status: 'active' });
  if (!session) throw ApiError.conflict('This table has no active dining session');
  const orders = await Order.find({ tableSession: session._id, status: { $ne: ORDER_STATUS.CANCELLED } });

  const notServed = orders.filter((o) => [ORDER_STATUS.PLACED, ORDER_STATUS.CONFIRMED, ORDER_STATUS.PREPARING, ORDER_STATUS.READY].includes(o.status));
  if (notServed.length) throw Object.assign(ApiError.conflict(`${notServed.length} order${notServed.length > 1 ? 's are' : ' is'} not served yet (${notServed.map((o) => `#${o.orderNo}`).join(', ')}). Serve or cancel ${notServed.length > 1 ? 'them' : 'it'} first.`), { code: 'ORDERS_PENDING' });
  const unpaid = orders.filter((o) => outstanding(o) > 0);
  if (unpaid.length) {
    const due = unpaid.reduce((a, o) => a + outstanding(o), 0);
    throw Object.assign(ApiError.conflict(`₹${(due / 100).toFixed(2)} is still unpaid. Take the payment before closing the table.`), { code: 'UNPAID', details: { due, orders: unpaid.map((o) => o.orderNo) } });
  }

  const now = new Date();
  const group = await Table.find({ mergedInto: owner._id });
  await withTxn(async (s) => {
    for (const o of orders) {
      if (o.status === ORDER_STATUS.SERVED) {
        const fresh = await Order.findById(o._id).session(s);
        fresh.status = ORDER_STATUS.COMPLETED;
        fresh.statusHistory.push({ status: ORDER_STATUS.COMPLETED, at: now, by: user._id, reason: 'Table closed' });
        await fresh.save({ session: s });
      }
    }
    await TableSession.updateOne({ _id: session._id }, { status: 'closed', closedAt: now, closedBy: user._id, closeNote: note }, { session: s });
    await Reservation.updateMany({ session: session._id, status: 'seated' }, { status: 'completed' }, { session: s });
    const hadFood = orders.length > 0;
    await Table.updateOne({ _id: owner._id }, hadFood ? { status: TABLE_STATUS.UNAVAILABLE, unavailableReason: 'cleaning' } : { status: TABLE_STATUS.AVAILABLE, $unset: { unavailableReason: 1 } }, { session: s });
    if (group.length) await Table.updateMany({ mergedInto: owner._id }, { $unset: { mergedInto: 1 }, status: hadFood ? TABLE_STATUS.UNAVAILABLE : TABLE_STATUS.AVAILABLE, ...(hadFood ? { unavailableReason: 'cleaning' } : {}) }, { session: s });
  });
  await completeTableRequests(owner._id, user._id);
  emitBranch(owner.branch, 'table:updated', { id: owner._id, closed: true });
  emitTo(rooms.session(session._id), 'session:closed', { sessionId: session._id });
  for (const o of orders) emitBranch(o.branch, 'order:updated', { orderId: o._id, tableSession: session._id });
  return { closed: true, sessionId: session._id, orders: orders.length, needsCleaning: orders.length > 0, startedAt: session.startedAt, closedAt: now, table: owner.number };
}

// ---------------------------------------------------------------------------------------------
// Transfer / merge
// ---------------------------------------------------------------------------------------------
/** Moves a party (their session, orders, kitchen tickets) to a free table. The guests' phones keep working. */
export async function transferSession(user, { from, to }) {
  if (String(from) === String(to)) throw ApiError.badRequest('Choose a different table');
  const [src, dst] = await Promise.all([loadTable(user, from), loadTable(user, to)]);
  if (String(src.branch) !== String(dst.branch)) throw ApiError.badRequest('Tables must be in the same branch');
  if (src.mergedInto || dst.mergedInto) throw ApiError.conflict('Unmerge the tables first');
  if (await Table.exists({ mergedInto: src._id })) throw ApiError.conflict('This table is merged with others. Unmerge them first.');
  const session = await TableSession.findOne({ table: src._id, status: 'active' });
  if (!session) throw ApiError.conflict('The first table has no active dining session');
  if (!dst.isActive) throw ApiError.conflict('The new table is not in use');
  if (await TableSession.exists({ table: dst._id, status: 'active' }) || dst.status !== TABLE_STATUS.AVAILABLE) throw ApiError.conflict(`Table ${dst.number} is not free`);
  if (await Table.exists({ mergedInto: dst._id })) throw ApiError.conflict(`Table ${dst.number} is merged with others`);

  const now = new Date();
  const orderIds = (await Order.find({ tableSession: session._id }).select('_id status').lean());
  const hadOrders = orderIds.length > 0;
  await withTxn(async (s) => {
    await TableSession.updateOne({ _id: session._id }, { table: dst._id, $push: { transfers: { from: src._id, to: dst._id, at: now, by: user._id } } }, { session: s });
    await Order.updateMany({ tableSession: session._id }, { table: dst._id }, { session: s });
    await KitchenTicket.updateMany({ order: { $in: orderIds.map((o) => o._id) }, status: { $nin: ['served', 'cancelled'] } }, { tableNumber: dst.number }, { session: s });
    await Table.updateOne({ _id: dst._id }, { status: src.status, $unset: { unavailableReason: 1 }, ...(session.waiter ? { assignedWaiter: session.waiter } : {}) }, { session: s });
    await Table.updateOne({ _id: src._id }, hadOrders ? { status: TABLE_STATUS.UNAVAILABLE, unavailableReason: 'cleaning' } : { status: TABLE_STATUS.AVAILABLE, $unset: { unavailableReason: 1 } }, { session: s });
  });
  await ServiceRequest.updateMany({ table: src._id, status: { $in: ['open', 'acknowledged'] }, kind: { $ne: 'cleaning' } }, { table: dst._id, tableNumber: dst.number });
  emitBranch(src.branch, 'table:updated', { id: src._id });
  emitBranch(src.branch, 'table:updated', { id: dst._id });
  emitTo(rooms.session(session._id), 'session:updated', { sessionId: session._id, tableNumber: dst.number });
  for (const o of orderIds.filter((x) => LIVE.includes(x.status))) emitTicketsForOrder(o._id, 'ticket:updated').catch(() => {});
  return { from: src.number, to: dst.number, sessionId: session._id };
}

/** Joins tables for a large group. Sessions of the other tables are folded into the primary table's session. */
export async function mergeTables(user, { primary, tables }) {
  const ids = [...new Set(tables.map(String))].filter((id) => id !== String(primary));
  if (!ids.length) throw ApiError.badRequest('Choose at least one more table to merge');
  const main = await loadTable(user, primary);
  const others = await Promise.all(ids.map((id) => loadTable(user, id)));
  if (others.some((t) => String(t.branch) !== String(main.branch))) throw ApiError.badRequest('Tables must be in the same branch');
  if (main.mergedInto) throw ApiError.conflict(`Table ${main.number} is already merged into another table`);
  for (const t of others) {
    if (t.mergedInto) throw ApiError.conflict(`Table ${t.number} is already merged`);
    if (await Table.exists({ mergedInto: t._id })) throw ApiError.conflict(`Table ${t.number} already leads a merged group`);
    if (!t.isActive) throw ApiError.conflict(`Table ${t.number} is not in use`);
    if (t.status === TABLE_STATUS.UNAVAILABLE) throw ApiError.conflict(`Table ${t.number} is unavailable`);
  }
  if (main.status === TABLE_STATUS.UNAVAILABLE) throw ApiError.conflict(`Table ${main.number} is unavailable`);

  const sessions = await TableSession.find({ table: { $in: [main._id, ...others.map((t) => t._id)] }, status: 'active' });
  const mainSession = sessions.find((s) => String(s.table) === String(main._id)) || sessions[0] || null;
  const folded = sessions.filter((s) => mainSession && String(s._id) !== String(mainSession._id));
  const now = new Date();
  await withTxn(async (s) => {
    if (mainSession && String(mainSession.table) !== String(main._id)) await TableSession.updateOne({ _id: mainSession._id }, { table: main._id }, { session: s });
    for (const f of folded) {
      await Order.updateMany({ tableSession: f._id }, { tableSession: mainSession._id, table: main._id }, { session: s });
      await TableSession.updateOne({ _id: f._id }, { status: 'closed', closedAt: now, closedBy: user._id, closeNote: `Merged into table ${main.number}` }, { session: s });
    }
    await Table.updateMany({ _id: { $in: others.map((t) => t._id) } }, { mergedInto: main._id, status: TABLE_STATUS.AVAILABLE, $unset: { unavailableReason: 1, assignedWaiter: 1 } }, { session: s });
    if (mainSession && main.status === TABLE_STATUS.AVAILABLE) await Table.updateOne({ _id: main._id }, { status: TABLE_STATUS.OCCUPIED }, { session: s });
  });
  if (mainSession) {
    const moved = await Order.find({ tableSession: mainSession._id, status: { $in: LIVE } }).select('_id').lean();
    await KitchenTicket.updateMany({ order: { $in: moved.map((o) => o._id) }, status: { $nin: ['served', 'cancelled'] } }, { tableNumber: main.number });
    for (const o of moved) emitTicketsForOrder(o._id, 'ticket:updated').catch(() => {});
    await syncTableStatus(main._id);
  }
  for (const f of folded) emitTo(rooms.session(f._id), 'session:closed', { sessionId: f._id, merged: true });
  emitBranch(main.branch, 'table:updated', { merged: true });
  return { primary: main.number, merged: others.map((t) => t.number), foldedSessions: folded.length };
}

/** Splits a merged group again. The tables go back to normal; any open session stays with the primary table. */
export async function unmergeTables(user, tableId) {
  const t = await loadTable(user, tableId);
  const primary = t.mergedInto ? await Table.findById(t.mergedInto) : t;
  const group = await Table.find({ mergedInto: primary._id });
  if (!group.length) throw ApiError.conflict('This table is not merged');
  await Table.updateMany({ mergedInto: primary._id }, { $unset: { mergedInto: 1 }, status: TABLE_STATUS.AVAILABLE });
  emitBranch(primary.branch, 'table:updated', { unmerged: true });
  return { primary: primary.number, released: group.map((x) => x.number) };
}

// ---------------------------------------------------------------------------------------------
// Assignment, cleaning, reservations flag, bill requests
// ---------------------------------------------------------------------------------------------
/** Managers assign any waiter of the branch; a waiter may only claim or release a table for themselves. */
export async function assignWaiter(user, tableId, waiterId) {
  const t = await loadTable(user, tableId);
  const canManage = user.permissions.includes('tables:manage');
  if (!canManage) {
    if (user.role !== ROLES.WAITER) throw ApiError.forbidden();
    if (waiterId && String(waiterId) !== String(user._id)) throw ApiError.forbidden('You can only assign a table to yourself');
    if (!waiterId && t.assignedWaiter && String(t.assignedWaiter) !== String(user._id)) throw ApiError.forbidden('This table belongs to another waiter');
    if (waiterId && t.assignedWaiter && String(t.assignedWaiter) !== String(user._id)) throw ApiError.conflict('This table already has a waiter');
  }
  if (waiterId) {
    const w = await User.exists({ _id: waiterId, restaurant: t.restaurant, role: ROLES.WAITER, branches: t.branch, isActive: true });
    if (!w) throw ApiError.badRequest('Waiter not found in this branch');
  }
  t.assignedWaiter = waiterId || undefined;
  await t.save();
  const session = await TableSession.findOneAndUpdate({ table: t._id, status: 'active' }, waiterId ? { waiter: waiterId } : { $unset: { waiter: 1 } });
  if (session) await Order.updateMany({ tableSession: session._id, status: { $in: LIVE } }, waiterId ? { assignedWaiter: waiterId } : { $unset: { assignedWaiter: 1 } });
  emitBranch(t.branch, 'table:updated', { id: t._id });
  return { table: t.number, assignedWaiter: t.assignedWaiter };
}

/** Table needs cleaning (guests left) or has been cleaned. Only for tables without a live dining session. */
export async function setCleaning(user, tableId, needed) {
  const t = await loadTable(user, tableId);
  if (t.mergedInto) throw ApiError.conflict('This table is merged into another one');
  if (await TableSession.exists({ table: t._id, status: 'active' })) throw ApiError.conflict('Close the dining session first');
  if (needed) {
    t.status = TABLE_STATUS.UNAVAILABLE;
    t.unavailableReason = 'cleaning';
  } else {
    if (t.status !== TABLE_STATUS.UNAVAILABLE) throw ApiError.conflict('This table does not need cleaning');
    t.status = TABLE_STATUS.AVAILABLE;
    t.unavailableReason = undefined;
  }
  await t.save();
  emitBranch(t.branch, 'table:updated', { id: t._id });
  return { table: t.number, status: t.status };
}

/** Marks a free table reserved (held for a booking) or releases the hold. Full reservations arrive in Phase 7. */
export async function setReserved(user, tableId, reserved) {
  const t = await loadTable(user, tableId);
  if (t.mergedInto || await TableSession.exists({ table: t._id, status: 'active' })) throw ApiError.conflict('This table is in use');
  if (reserved && t.status !== TABLE_STATUS.AVAILABLE) throw ApiError.conflict('Only a free table can be reserved');
  if (!reserved && t.status !== TABLE_STATUS.RESERVED) throw ApiError.conflict('This table is not reserved');
  t.status = reserved ? TABLE_STATUS.RESERVED : TABLE_STATUS.AVAILABLE;
  await t.save();
  emitBranch(t.branch, 'table:updated', { id: t._id });
  return { table: t.number, status: t.status };
}

/** A waiter asks for the bill on a table's behalf; the cashier is alerted exactly as for a guest's request. */
export async function requestBillForTable(user, tableId) {
  const t = await loadTable(user, tableId);
  const owner = t.mergedInto ? await Table.findById(t.mergedInto) : t;
  const session = await TableSession.findOne({ table: owner._id, status: 'active' });
  if (!session) throw ApiError.conflict('This table has no active dining session');
  await createRequest({ table: owner, session, kind: 'bill', source: 'staff', user });
  return { table: owner.number };
}

export { activeSession };
