import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { Order, Table, TableSession } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { emitBranch } from './realtime.service.js';

const TOKEN_TTL = '12h';
const IDLE_NO_ORDER_MS = 6 * 3600_000; // an abandoned session with no orders is recycled

export function signSessionToken(session) {
  return jwt.sign({ qv: session.qrVersion }, env.JWT_TABLE_SECRET, { subject: String(session._id), audience: 'table-session', expiresIn: TOKEN_TTL });
}

export function verifySessionToken(token) {
  return jwt.verify(token, env.JWT_TABLE_SECRET, { audience: 'table-session' });
}

const EXPIRED = () => Object.assign(ApiError.unauthorized('Your table session has expired. Please scan the QR code again.'), { code: 'SESSION_EXPIRED' });

/** Resolves a verified token to a live session + table, or throws SESSION_EXPIRED. */
export async function loadSession(token) {
  let payload;
  try { payload = verifySessionToken(token); } catch { throw EXPIRED(); }
  const session = await TableSession.findById(payload.sub);
  if (!session || session.status !== 'active') throw EXPIRED();
  const table = await Table.findById(session.table).populate('restaurant', 'name logo isActive').populate('branch', 'name code isActive');
  // Regenerating/revoking a QR bumps the session's qrVersion (see bumpSessionQr), which invalidates tokens issued before.
  // A table transfer or merge does not touch it, so guests keep ordering from the same phone.
  if (!table || !table.isActive || table.qrRevoked || session.qrVersion !== payload.qv || !table.branch?.isActive || !table.restaurant?.isActive) throw EXPIRED();
  return { session, table };
}

/** Customer scans a QR: create or join the table's single active dining session. */
export async function joinByQrToken(qrToken) {
  const scanned = await Table.findOne({ qrToken });
  if (!scanned || scanned.qrRevoked || !scanned.isActive) throw ApiError.notFound('This QR code is no longer valid. Please ask the staff for help.');
  // Tables merged for a big group share one dining session, owned by the primary table: any of their QR codes joins it.
  const tableId = scanned.mergedInto || scanned._id;
  const table = await Table.findById(tableId).populate('restaurant', 'name logo isActive').populate('branch', 'name code isActive');
  if (!table || !table.isActive || !table.branch?.isActive || !table.restaurant?.isActive) {
    throw ApiError.notFound('This QR code is no longer valid. Please ask the staff for help.');
  }

  let session = await TableSession.findOne({ table: table._id, status: 'active' });
  if (session && Date.now() - session.startedAt.getTime() > IDLE_NO_ORDER_MS && !(await Order.exists({ tableSession: session._id }))) {
    session.status = 'closed';
    session.closedAt = new Date();
    await session.save();
    session = null;
  }
  if (!session) {
    try {
      session = await TableSession.create({ restaurant: table.restaurant._id, branch: table.branch._id, table: table._id, qrVersion: 1, waiter: table.assignedWaiter });
      emitBranch(table.branch._id, 'table:updated', { id: table._id });
    } catch (err) {
      if (err.code !== 11000) throw err; // two phones scanned at the same instant: join the winner's session
      session = await TableSession.findOne({ table: table._id, status: 'active' });
    }
  }
  return { session, table, token: signSessionToken(session) };
}

export const publicContext = (table, session) => ({
  session: { id: session._id, startedAt: session.startedAt },
  restaurant: { name: table.restaurant.name, logo: table.restaurant.logo?.url },
  branch: { name: table.branch.name },
  table: { number: table.number, label: table.label },
});
