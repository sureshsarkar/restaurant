import { Table, TableSession, User } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { randomToken } from '../utils/crypto.js';
import { tenantFilter } from '../utils/scope.js';
import { resolveBranch } from './scope.service.js';
import { emitBranch } from './realtime.service.js';

const newToken = () => randomToken(16); // 128-bit, unguessable

export async function listTables(user, { branch, all }) {
  const b = await resolveBranch(user, branch);
  const filter = { branch: b._id };
  if (all !== 'true') filter.isActive = true;
  const tables = await Table.find(filter).sort({ number: 1 }).populate('assignedWaiter', 'name').lean();
  const sessions = await TableSession.find({ branch: b._id, status: 'active' }).lean();
  const byTable = new Map(sessions.map((s) => [String(s.table), s]));
  return tables.map((t) => {
    const s = byTable.get(String(t._id));
    return { ...t, qrToken: undefined, activeSession: s ? { _id: s._id, startedAt: s.startedAt, guests: s.guests } : null };
  });
}

export async function createTable(user, body) {
  const b = await resolveBranch(user, body.branch);
  const { branch, ...rest } = body;
  const t = await Table.create({ ...rest, restaurant: b.restaurant, branch: b._id, qrToken: newToken() });
  emitBranch(b._id, 'table:updated', { id: t._id });
  return t;
}

export async function bulkCreate(user, { branch, from, to, capacity = 4, area }) {
  const b = await resolveBranch(user, branch);
  const existing = new Set((await Table.find({ branch: b._id, number: { $gte: from, $lte: to } }).select('number').lean()).map((t) => t.number));
  const docs = [];
  for (let n = from; n <= to; n++) if (!existing.has(n)) docs.push({ restaurant: b.restaurant, branch: b._id, number: n, capacity, area, qrToken: newToken() });
  const created = docs.length ? await Table.insertMany(docs) : [];
  emitBranch(b._id, 'table:updated', { bulk: true });
  return { created: created.length, skipped: existing.size };
}

async function loadTable(user, id) {
  const t = await Table.findOne({ _id: id, ...tenantFilter(user) });
  if (!t) throw ApiError.notFound('Table not found');
  return t;
}
export { loadTable };

/** Guest tokens of the table's live dining session (and of tables merged into it) stop working; guests scan the new QR. */
export async function bumpSessionQr(table) {
  await TableSession.updateMany({ status: 'active', table: table.mergedInto || table._id }, { $inc: { qrVersion: 1 } });
}

export async function updateTable(user, id, body) {
  const t = await loadTable(user, id);
  if (body.isActive === false || body.status === 'unavailable') {
    if (await TableSession.exists({ table: t._id, status: 'active' })) throw ApiError.conflict('This table has an active dining session. Close it first.');
  }
  if (body.status && ['occupied', 'preparing', 'bill_requested'].includes(t.status)) throw ApiError.conflict('Table status is controlled by its active dining session');
  if (body.assignedWaiter) {
    const w = await User.exists({ _id: body.assignedWaiter, restaurant: t.restaurant, role: 'waiter', branches: t.branch });
    if (!w) throw ApiError.badRequest('Waiter not found in this branch');
  }
  if (body.assignedWaiter === null) body.assignedWaiter = undefined;
  Object.assign(t, body);
  await t.save();
  emitBranch(t.branch, 'table:updated', { id: t._id });
  return t;
}

/** Issues a brand new token (old QR codes stop working immediately) and un-revokes the table. */
export async function regenerateQr(user, id) {
  const t = await loadTable(user, id);
  t.qrToken = newToken();
  t.qrVersion += 1;
  t.qrRevoked = false;
  await t.save();
  await bumpSessionQr(t);
  emitBranch(t.branch, 'table:updated', { id: t._id });
  return t;
}

export async function revokeQr(user, id) {
  const t = await loadTable(user, id);
  t.qrRevoked = true;
  t.qrVersion += 1;
  await t.save();
  await bumpSessionQr(t);
  emitBranch(t.branch, 'table:updated', { id: t._id });
  return t;
}

export async function tablesForCards(user, { branch, ids }) {
  const b = await resolveBranch(user, branch);
  const filter = { branch: b._id, isActive: true };
  if (ids) filter._id = { $in: ids.split(',') };
  const tables = await Table.find(filter).sort({ number: 1 });
  if (!tables.length) throw ApiError.notFound('No tables to print');
  return { branch: b, tables };
}

/** Public: resolves a scanned QR token. Reveals only what the menu page needs. */
export async function resolvePublicToken(token) {
  const t = await Table.findOne({ qrToken: token }).populate('branch', 'name isActive').populate('restaurant', 'name logo isActive');
  if (!t || t.qrRevoked || !t.isActive || !t.branch?.isActive || !t.restaurant?.isActive) throw ApiError.notFound('This QR code is no longer valid. Please ask the staff for help.');
  return {
    restaurant: { name: t.restaurant.name, logo: t.restaurant.logo?.url },
    branch: { name: t.branch.name },
    table: { number: t.number, label: t.label },
  };
}
