import { TABLE_STATUS } from '@rms/shared';
import { Customer, Reservation, Settings, Table, TableSession } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { logger } from '../config/logger.js';
import { resolveBranch } from './scope.service.js';
import { withTxn } from './order.service.js';
import { ensureSession } from './floor.service.js';
import { emitBranch } from './realtime.service.js';
import { notifyBranch } from './notification.service.js';
import { zonedDayStart } from './payment.service.js';

const OPEN = ['pending', 'confirmed', 'seated']; // statuses that occupy a table's time
const MIN = 60_000;

export async function resRules(restaurantId) {
  const s = await Settings.findOne({ restaurant: restaurantId }).select('reservations timezone').lean();
  return { durationMin: 90, graceMin: 15, holdWindowMin: 30, ...(s?.reservations || {}), timezone: s?.timezone || 'Asia/Kolkata' };
}

const view = (r, tableNo) => ({
  _id: r._id, kind: r.kind, status: r.status, customerName: r.customerName, phone: r.phone, guests: r.guests, start: r.start, end: r.end, notes: r.notes, cancelReason: r.cancelReason,
  seatedAt: r.seatedAt, createdAt: r.createdAt, table: r.table ? { _id: r.table._id || r.table, number: r.table.number ?? tableNo } : null,
});

const clash = (table, start, end, excludeId) => ({ table, status: { $in: OPEN }, start: { $lt: end }, end: { $gt: start }, ...(excludeId && { _id: { $ne: excludeId } }) });

/** Tables that fit the party and have no other booking inside the window, smallest first (so big tables stay free for big parties). */
export async function freeTables(branchId, { start, end, guests, excludeId }, dbSession) {
  const tables = await Table.find({ branch: branchId, isActive: true, mergedInto: null, capacity: { $gte: guests }, unavailableReason: { $ne: 'out_of_service' } }).sort({ capacity: 1, number: 1 }).session(dbSession || null).lean();
  if (!tables.length) return [];
  const busy = await Reservation.find({ branch: branchId, table: { $in: tables.map((t) => t._id) }, status: { $in: OPEN }, start: { $lt: end }, end: { $gt: start }, ...(excludeId && { _id: { $ne: excludeId } }) }).select('table').session(dbSession || null).lean();
  const taken = new Set(busy.map((b) => String(b.table)));
  return tables.filter((t) => !taken.has(String(t._id)));
}

async function linkCustomer(restaurantId, name, phone) {
  if (!phone) return undefined;
  const c = await Customer.findOneAndUpdate({ restaurant: restaurantId, phone, anonymisedAt: null }, { $setOnInsert: { marketingConsent: false, ...(name && { name }) } }, { upsert: true, new: true }).select('_id').lean().catch(() => null);
  return c?._id;
}

const announce = (r, type, title, message) => {
  emitBranch(r.branch, `reservation:${type === 'new_reservation' ? 'created' : 'updated'}`, { id: r._id, kind: r.kind, status: r.status });
  return notifyBranch({ restaurant: r.restaurant, branch: r.branch, type, title, message, audienceRoles: ['manager', 'owner', 'cashier', 'waiter'], payload: { reservationId: r._id } });
};
const whenText = (d, tz) => new Intl.DateTimeFormat('en-IN', { timeZone: tz, day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(d);

// ---------------------------------------------------------------------------------------------
export async function listReservations(user, q) {
  const b = await resolveBranch(user, q.branch);
  const { timezone } = await resRules(b.restaurant);
  const f = { branch: b._id, kind: { $ne: 'waitlist' } };
  if (q.date) { const from = zonedDayStart(q.date, timezone); f.start = { $gte: from, $lt: new Date(from.getTime() + 86400_000) }; }
  if (q.status) f.status = q.status;
  const items = await Reservation.find(f).sort({ start: 1 }).populate('table', 'number capacity').limit(500).lean();
  return items.map((r) => view(r));
}

export async function availability(user, q) {
  const b = await resolveBranch(user, q.branch);
  const rules = await resRules(b.restaurant);
  const start = new Date(q.start); const end = new Date(start.getTime() + (q.durationMin || rules.durationMin) * MIN);
  const tables = await freeTables(b._id, { start, end, guests: q.guests });
  return { start, end, tables: tables.map((t) => ({ _id: t._id, number: t.number, capacity: t.capacity, area: t.area })) };
}

export async function createReservation(user, body) {
  const b = await resolveBranch(user, body.branch);
  const rules = await resRules(b.restaurant);
  const start = new Date(body.start); const end = new Date(start.getTime() + (body.durationMin || rules.durationMin) * MIN);
  if (start.getTime() < Date.now() - 5 * MIN) throw ApiError.badRequest('The reservation time is in the past');
  if (start.getTime() > Date.now() + 90 * 86400_000) throw ApiError.badRequest('Reservations open up to 90 days ahead');
  const customer = await linkCustomer(b.restaurant, body.customerName, body.phone);
  const dup = await Reservation.exists({ branch: b._id, phone: body.phone, status: { $in: ['pending', 'confirmed'] }, start: { $lt: end }, end: { $gt: start }, kind: 'reservation' });
  if (dup) throw ApiError.conflict('This phone number already has a reservation at that time');

  const created = await withTxn(async (s) => {
    const candidates = body.table
      ? (await Table.find({ _id: body.table, branch: b._id, isActive: true, mergedInto: null }).session(s).lean())
      : await freeTables(b._id, { start, end, guests: body.guests }, s);
    if (body.table && !candidates.length) throw ApiError.notFound('Table not found');
    if (body.table && candidates[0].capacity < body.guests) throw ApiError.badRequest(`Table ${candidates[0].number} seats only ${candidates[0].capacity}`);
    for (const t of candidates) {
      await Table.updateOne({ _id: t._id }, { $inc: { reservationSeq: 1 } }, { session: s }); // two bookings for one table now conflict and one retries
      if (await Reservation.exists(clash(t._id, start, end)).session(s)) continue;
      const [r] = await Reservation.create([{ restaurant: b.restaurant, branch: b._id, table: t._id, customer, customerName: body.customerName, phone: body.phone, guests: body.guests, start, end, kind: 'reservation', status: 'confirmed', notes: body.notes, createdBy: user._id }], { session: s });
      return { r, number: t.number };
    }
    return null;
  });
  if (!created) throw ApiError.conflict(body.table ? 'That table is already booked at that time' : 'No table is free for that many guests at that time. Try another time, or add them to the waiting list.');
  announce(created.r, 'new_reservation', `New reservation - Table ${created.number}`, `${body.customerName}, ${body.guests} guests, ${whenText(start, rules.timezone)}`);
  return view(created.r, created.number);
}

async function editable(user, id) {
  const r = await Reservation.findOne({ _id: id, restaurant: user.restaurant });
  if (!r) throw ApiError.notFound('Reservation not found');
  await resolveBranch(user, r.branch);
  return r;
}

export async function updateReservation(user, id, body) {
  const r = await editable(user, id);
  if (!['pending', 'confirmed'].includes(r.status) || r.kind === 'waitlist') throw ApiError.conflict('Only a booking that has not been seated can be changed');
  const rules = await resRules(r.restaurant);
  const start = body.start ? new Date(body.start) : r.start;
  const duration = body.durationMin || Math.round((r.end - r.start) / MIN);
  const end = new Date(start.getTime() + duration * MIN);
  const guests = body.guests || r.guests;
  const tableId = body.table || r.table;
  if (body.start && start.getTime() < Date.now() - 5 * MIN) throw ApiError.badRequest('The reservation time is in the past');
  await withTxn(async (s) => {
    const t = await Table.findOne({ _id: tableId, branch: r.branch, isActive: true }).session(s);
    if (!t) throw ApiError.notFound('Table not found');
    if (t.capacity < guests) throw ApiError.badRequest(`Table ${t.number} seats only ${t.capacity}`);
    await Table.updateOne({ _id: t._id }, { $inc: { reservationSeq: 1 } }, { session: s });
    if (await Reservation.exists(clash(t._id, start, end, r._id)).session(s)) throw ApiError.conflict(`Table ${t.number} is already booked in that window`);
    await Reservation.updateOne({ _id: r._id }, { start, end, guests, table: t._id, ...(body.customerName && { customerName: body.customerName }), ...(body.phone && { phone: body.phone }), ...(body.notes !== undefined && { notes: body.notes }) }, { session: s });
  });
  const fresh = await Reservation.findById(r._id).populate('table', 'number capacity').lean();
  announce(fresh, 'reservation_updated', 'Reservation changed', `${fresh.customerName}, ${fresh.guests} guests, ${whenText(fresh.start, rules.timezone)}`);
  return view(fresh);
}

export async function cancelReservation(user, id, reason) {
  const r = await editable(user, id);
  const claimed = await Reservation.findOneAndUpdate({ _id: r._id, status: { $in: ['pending', 'confirmed'] } }, { status: 'cancelled', cancelReason: reason }, { new: true });
  if (!claimed) throw ApiError.conflict('This booking can no longer be cancelled');
  announce(claimed, 'reservation_cancelled', 'Reservation cancelled', `${claimed.customerName} (${claimed.guests} guests)${reason ? `: ${reason}` : ''}`);
  return view(claimed);
}

export async function markNoShow(user, id) {
  const r = await editable(user, id);
  if (r.start.getTime() > Date.now()) throw ApiError.conflict('The booking time has not arrived yet');
  const claimed = await Reservation.findOneAndUpdate({ _id: r._id, kind: 'reservation', status: 'confirmed' }, { status: 'no_show' }, { new: true });
  if (!claimed) throw ApiError.conflict('Only a confirmed booking can be marked as a no-show');
  emitBranch(claimed.branch, 'reservation:updated', { id: claimed._id, status: claimed.status });
  return view(claimed);
}

// ---------------------------------------------------------------------------------------------
// Seating: bookings, waiting parties and walk-ins all end up as a dining session on a table
// ---------------------------------------------------------------------------------------------
/** A table is free *right now* when nobody sits there and no other booking touches the coming dining window. */
async function freeNow(branchId, { guests, duration, excludeId, tableId }) {
  const start = new Date(); const end = new Date(start.getTime() + duration * MIN);
  const list = await freeTables(branchId, { start, end, guests, excludeId });
  const sessions = await TableSession.find({ branch: branchId, status: 'active' }).select('table').lean();
  const occupied = new Set(sessions.map((s) => String(s.table)));
  return list.filter((t) => !occupied.has(String(t._id)) && t.unavailableReason !== 'cleaning' && [TABLE_STATUS.AVAILABLE, TABLE_STATUS.RESERVED].includes(t.status) && (!tableId || String(t._id) === String(tableId)));
}

async function seatOn(user, r, table) {
  const { session, table: owner } = await ensureSession(table, { waiterId: undefined });
  if (await Reservation.exists({ session: session._id, _id: { $ne: r._id } })) throw ApiError.conflict(`Table ${owner.number} was just taken`);
  await TableSession.updateOne({ _id: session._id }, { guests: r.guests });
  await Table.updateOne({ _id: owner._id, status: { $in: [TABLE_STATUS.AVAILABLE, TABLE_STATUS.RESERVED] } }, { status: TABLE_STATUS.OCCUPIED });
  emitBranch(owner.branch, 'table:updated', { id: owner._id, status: TABLE_STATUS.OCCUPIED });
  return { session, number: owner.number, tableId: owner._id };
}

export async function seat(user, id, { table: wanted } = {}) {
  const r = await editable(user, id);
  const rules = await resRules(r.restaurant);
  // claim first: only one request can seat this party
  const claimed = await Reservation.findOneAndUpdate({ _id: r._id, status: { $in: ['pending', 'confirmed'] } }, { status: 'seated', seatedAt: new Date() }, { new: true });
  if (!claimed) throw ApiError.conflict('This party has already been seated, cancelled or marked as a no-show');
  try {
    const duration = Math.round((r.end - r.start) / MIN) || rules.durationMin;
    const target = wanted || r.table;
    const candidates = await freeNow(r.branch, { guests: r.guests, duration, excludeId: r._id, tableId: target });
    const chosen = target ? candidates[0] : candidates[0];
    if (!chosen) throw ApiError.conflict(target ? 'That table is not free right now (someone is seated, it is being cleaned, or another booking is close)' : 'No table is free right now for this party');
    const tbl = await Table.findById(chosen._id);
    const { session, number, tableId } = await seatOn(user, claimed, tbl);
    const now = new Date();
    const upd = { session: session._id, table: tableId, ...(r.kind !== 'reservation' || r.start > now ? { start: now, end: new Date(now.getTime() + duration * MIN) } : {}) };
    const out = await Reservation.findByIdAndUpdate(r._id, upd, { new: true }).populate('table', 'number capacity').lean();
    emitBranch(r.branch, 'reservation:updated', { id: r._id, status: 'seated' });
    return { reservation: view(out), table: number, sessionId: session._id };
  } catch (err) {
    await Reservation.updateOne({ _id: r._id, status: 'seated', session: null }, { status: r.status, $unset: { seatedAt: 1 } }); // seating failed: the party is back where it was
    throw err;
  }
}

export async function walkIn(user, body) {
  const b = await resolveBranch(user, body.branch);
  const rules = await resRules(b.restaurant);
  const free = await freeNow(b._id, { guests: body.guests, duration: rules.durationMin, tableId: body.table });
  if (!free.length) throw ApiError.conflict(body.table ? 'That table is not free right now' : 'No table is free right now for that many guests. Add the party to the waiting list.');
  const now = new Date();
  const customer = await linkCustomer(b.restaurant, body.customerName, body.phone);
  const r = await Reservation.create({ restaurant: b.restaurant, branch: b._id, customer, customerName: body.customerName || 'Walk-in', phone: body.phone, guests: body.guests, start: now, end: new Date(now.getTime() + rules.durationMin * MIN), kind: 'walk_in', status: 'confirmed', createdBy: user._id });
  try { return await seat(user, r._id, { table: free[0]._id }); }
  catch (err) { await Reservation.deleteOne({ _id: r._id }); throw err; }
}

// ---------------------------------------------------------------------------------------------
// Waiting list
// ---------------------------------------------------------------------------------------------
export async function addToWaitlist(user, body) {
  const b = await resolveBranch(user, body.branch);
  const rules = await resRules(b.restaurant);
  const open = await Reservation.exists({ branch: b._id, kind: 'waitlist', status: 'pending', phone: body.phone });
  if (open) throw ApiError.conflict('This phone number is already on the waiting list');
  const now = new Date();
  const customer = await linkCustomer(b.restaurant, body.customerName, body.phone);
  const r = await Reservation.create({ restaurant: b.restaurant, branch: b._id, customer, customerName: body.customerName, phone: body.phone, guests: body.guests, start: now, end: new Date(now.getTime() + rules.durationMin * MIN), kind: 'waitlist', status: 'pending', notes: body.notes, createdBy: user._id });
  emitBranch(b._id, 'reservation:created', { id: r._id, kind: 'waitlist' });
  return view(r);
}

/** The queue in arrival order; for each party the first free table that fits, so the host can seat them with one tap. */
export async function listWaitlist(user, q) {
  const b = await resolveBranch(user, q.branch);
  const rules = await resRules(b.restaurant);
  const queue = await Reservation.find({ branch: b._id, kind: 'waitlist', status: 'pending' }).sort({ createdAt: 1 }).lean();
  const used = new Set();
  const out = [];
  for (const r of queue) {
    const free = (await freeNow(b._id, { guests: r.guests, duration: rules.durationMin })).find((t) => !used.has(String(t._id)));
    if (free) used.add(String(free._id));
    out.push({ ...view(r), waitingMin: Math.round((Date.now() - r.createdAt.getTime()) / MIN), suggestedTable: free ? { _id: free._id, number: free.number, capacity: free.capacity } : null });
  }
  return out;
}

export async function removeFromWaitlist(user, id, reason) {
  const r = await editable(user, id);
  const claimed = await Reservation.findOneAndUpdate({ _id: r._id, kind: 'waitlist', status: 'pending' }, { status: 'cancelled', cancelReason: reason || 'Left the queue' }, { new: true });
  if (!claimed) throw ApiError.conflict('This party is no longer waiting');
  emitBranch(claimed.branch, 'reservation:updated', { id: claimed._id, status: 'cancelled' });
  return view(claimed);
}

// ---------------------------------------------------------------------------------------------
/** A confirmed booking that nobody turned up for within the grace period becomes a no-show and frees its table. */
export async function expireNoShows(now = new Date()) {
  let n = 0;
  for (const s of await Settings.find().select('restaurant reservations').lean()) {
    const grace = s.reservations?.graceMin ?? 15;
    const r = await Reservation.updateMany({ restaurant: s.restaurant, kind: 'reservation', status: 'confirmed', start: { $lt: new Date(now.getTime() - grace * MIN) } }, { status: 'no_show' });
    n += r.modifiedCount;
  }
  return n;
}
export function startReservationJob(intervalMs = 60_000) {
  const t = setInterval(() => expireNoShows().catch((err) => logger.error({ err }, 'no-show job failed')), intervalMs);
  t.unref();
  return t;
}

/** For the floor plan: free tables with a booking starting soon (or a late guest still being held) show as reserved. */
export async function upcomingByTable(branchId, restaurantId, now = new Date()) {
  const rules = await resRules(restaurantId);
  const rs = await Reservation.find({ branch: branchId, kind: 'reservation', status: 'confirmed', start: { $lte: new Date(now.getTime() + rules.holdWindowMin * MIN), $gt: new Date(now.getTime() - rules.graceMin * MIN) } }).sort({ start: 1 }).lean();
  const map = new Map();
  for (const r of rs) if (r.table && !map.has(String(r.table))) map.set(String(r.table), { _id: r._id, name: r.customerName, guests: r.guests, start: r.start });
  return map;
}
