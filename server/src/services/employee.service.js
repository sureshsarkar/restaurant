import { ROLES } from '@rms/shared';
import { Attendance, AuditLog, Employee, Expense, Order, Payment, Settings, Shift, Table, User, nextSequence } from '../models/index.js';
import { ApiError } from '../utils/ApiError.js';
import { resolveBranch } from './scope.service.js';
import { zonedDayStart } from './payment.service.js';
import { assignWaiter } from './floor.service.js';

const STAFF = [ROLES.OWNER, ROLES.MANAGER, ROLES.KITCHEN, ROLES.WAITER, ROLES.CASHIER];
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const toMin = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));

// ---------------------------------------------------------------------------------------------
// Dates are YYYY-MM-DD strings in the restaurant's time zone
// ---------------------------------------------------------------------------------------------
async function tzOf(restaurant) { return (await Settings.findOne({ restaurant }).select('timezone').lean())?.timezone || 'Asia/Kolkata'; }
const dayOf = (d, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(d);
const monthOf = (day) => day.slice(0, 7);
function eachDay(from, to) {
  const out = []; const end = Date.parse(`${to}T00:00:00Z`);
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= end; t += 86400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}
const daysInMonth = (month) => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate();

// ---------------------------------------------------------------------------------------------
// Profiles. Every staff account can have an employee profile; it is created the first time it is needed.
// ---------------------------------------------------------------------------------------------
async function staffUser(actor, userId) {
  const u = await User.findOne({ _id: userId, restaurant: actor.restaurant, role: { $in: STAFF } });
  if (!u) throw ApiError.notFound('Staff member not found');
  if (actor.role !== ROLES.OWNER && actor.role !== ROLES.SUPER_ADMIN && !u.branches.some((b) => (actor.branches || []).map(String).includes(String(b)))) throw ApiError.notFound('Staff member not found');
  return u;
}

export async function ensureEmployee(u) {
  const found = await Employee.findOne({ user: u._id });
  if (found) return found;
  const branch = u.branches?.[0];
  if (!branch) throw ApiError.badRequest('This account is not assigned to a branch');
  const code = `EMP-${String(await nextSequence(`emp:${u.restaurant}`)).padStart(3, '0')}`;
  try { return await Employee.create({ restaurant: u.restaurant, branch, user: u._id, employeeCode: code, designation: u.role, joinedOn: u.createdAt }); }
  catch (err) { if (err.code === 11000) return Employee.findOne({ user: u._id }); throw err; }
}

/** Staff created before an employee record existed (or by other modules) get one here, so payroll and leave never skip anybody. */
async function syncBranchEmployees(b) {
  const users = await User.find({ restaurant: b.restaurant, role: { $in: STAFF }, branches: b._id }).select('_id restaurant createdAt role branches');
  if (!users.length) return;
  const have = new Set((await Employee.find({ user: { $in: users.map((u) => u._id) } }).select('user').lean()).map((e) => String(e.user)));
  for (const u of users.filter((x) => !have.has(String(x._id)))) {
    try { await ensureEmployee(u); } catch { /* an account with no branch cannot be an employee; skip it */ }
  }
}

const personView = (u) => ({ _id: u._id, name: u.name, email: u.email, role: u.role, isActive: u.isActive, branches: u.branches });
const profileView = (e) => ({ employeeCode: e.employeeCode, designation: e.designation, joinedOn: e.joinedOn, salary: e.salary });

export async function listEmployees(user, q) {
  const b = await resolveBranch(user, q.branch);
  const tz = await tzOf(b.restaurant);
  await syncBranchEmployees(b);
  const users = await User.find({ restaurant: b.restaurant, role: { $in: STAFF }, branches: b._id }).sort({ name: 1 });
  const today = dayOf(new Date(), tz);
  const emps = await Employee.find({ user: { $in: users.map((u) => u._id) } });
  const byUser = new Map(emps.map((e) => [String(e.user), e]));
  const att = await Attendance.find({ branch: b._id, date: today });
  const attBy = new Map(att.map((a) => [String(a.employee), a]));
  const tables = await Table.find({ branch: b._id, assignedWaiter: { $in: users.map((u) => u._id) } }).select('number assignedWaiter').lean();
  const rows = [];
  for (const u of users) {
    const e = byUser.get(String(u._id));
    const a = e && attBy.get(String(e._id));
    rows.push({
      user: personView(u), profile: e ? profileView(e) : null,
      today: a ? { status: a.status, checkIn: a.checkIn, checkOut: a.checkOut } : null,
      tables: tables.filter((t) => String(t.assignedWaiter) === String(u._id)).map((t) => t.number).sort((x, y) => x - y),
    });
  }
  return { date: today, rows };
}

export async function updateProfile(actor, userId, body) {
  const u = await staffUser(actor, userId);
  const e = await ensureEmployee(u);
  for (const k of ['designation', 'joinedOn', 'salary']) if (body[k] !== undefined) e[k] = body[k];
  if (body.employeeCode !== undefined) e.employeeCode = body.employeeCode;
  await e.save();
  return { user: personView(u), profile: profileView(e) };
}

// ---------------------------------------------------------------------------------------------
// Attendance
// ---------------------------------------------------------------------------------------------
const attView = (a) => ({ _id: a._id, date: a.date, status: a.status, checkIn: a.checkIn, checkOut: a.checkOut, workedMin: a.checkIn && a.checkOut ? Math.round((a.checkOut - a.checkIn) / 60000) : null, source: a.source, note: a.note });

async function selfEmployee(user) {
  if (!STAFF.includes(user.role)) throw ApiError.forbidden('Only staff can use attendance');
  const u = await User.findById(user._id);
  return { u, e: await ensureEmployee(u) };
}

export async function checkIn(user) {
  const { e } = await selfEmployee(user);
  const tz = await tzOf(e.restaurant);
  const date = dayOf(new Date(), tz);
  const existing = await Attendance.findOne({ employee: e._id, date });
  if (existing?.checkIn) throw ApiError.conflict('You are already checked in today');
  if (existing && existing.status === 'leave') throw ApiError.conflict('You are on approved leave today');
  const doc = await Attendance.findOneAndUpdate({ employee: e._id, date }, { $set: { checkIn: new Date(), status: 'present', source: 'self', markedBy: user._id }, $setOnInsert: { restaurant: e.restaurant, branch: e.branch } }, { upsert: true, new: true });
  return attView(doc);
}

export async function checkOut(user) {
  const { e } = await selfEmployee(user);
  const date = dayOf(new Date(), await tzOf(e.restaurant));
  const r = await Attendance.findOneAndUpdate({ employee: e._id, date, checkIn: { $ne: null }, checkOut: null }, { checkOut: new Date() }, { new: true });
  if (!r) throw ApiError.conflict(await Attendance.exists({ employee: e._id, date, checkOut: { $ne: null } }) ? 'You already checked out today' : 'Check in first');
  return attView(r);
}

export async function myAttendance(user, { month } = {}) {
  const { e } = await selfEmployee(user);
  const tz = await tzOf(e.restaurant);
  const m = month || monthOf(dayOf(new Date(), tz));
  const items = await Attendance.find({ employee: e._id, date: { $gte: `${m}-01`, $lte: `${m}-31` } }).sort({ date: -1 });
  const today = dayOf(new Date(), tz);
  return { month: m, today: attView(items.find((a) => a.date === today) || { date: today, status: null }), items: items.map(attView) };
}

export async function markAttendance(actor, { userId, date, status, checkIn: ci, checkOut: co, note }) {
  const u = await staffUser(actor, userId);
  const e = await ensureEmployee(u);
  const tz = await tzOf(e.restaurant);
  if (date > dayOf(new Date(), tz)) throw ApiError.badRequest('You cannot mark attendance for a future day');
  const set = { status, source: 'manager', markedBy: actor._id, note };
  const clock = (hhmm) => (hhmm ? new Date(zonedDayStart(date, tz).getTime() + toMin(hhmm) * 60_000) : undefined);
  const unset = {};
  if (status === 'absent' || status === 'leave') { unset.checkIn = 1; unset.checkOut = 1; } else { if (ci) set.checkIn = clock(ci); if (co) set.checkOut = clock(co); }
  if (set.checkIn && set.checkOut && set.checkOut <= set.checkIn) throw ApiError.badRequest('Check-out must be after check-in');
  const doc = await Attendance.findOneAndUpdate({ employee: e._id, date }, { $set: set, ...(Object.keys(unset).length && { $unset: unset }), $setOnInsert: { restaurant: e.restaurant, branch: e.branch } }, { upsert: true, new: true });
  return attView(doc);
}

export async function listAttendance(actor, q) {
  const b = await resolveBranch(actor, q.branch);
  const filter = { branch: b._id, date: { $gte: q.from, $lte: q.to } };
  if (q.userId) { const e = await Employee.findOne({ user: q.userId, branch: b._id }); filter.employee = e?._id || null; }
  const items = await Attendance.find(filter).sort({ date: -1 }).populate({ path: 'employee', select: 'user employeeCode', populate: { path: 'user', select: 'name role' } }).limit(2000);
  return items.map((a) => ({ ...attView(a), employee: { _id: a.employee?.user?._id, name: a.employee?.user?.name, role: a.employee?.user?.role, code: a.employee?.employeeCode } }));
}

// ---------------------------------------------------------------------------------------------
// Shifts (planned work times; same-day only)
// ---------------------------------------------------------------------------------------------
export async function createShift(actor, { userId, date, startTime, endTime, note }) {
  if (!HHMM.test(startTime) || !HHMM.test(endTime)) throw ApiError.badRequest('Use HH:mm times');
  if (toMin(endTime) <= toMin(startTime)) throw ApiError.badRequest('A shift must end after it starts (split overnight shifts into two days)');
  const u = await staffUser(actor, userId);
  const e = await ensureEmployee(u);
  const same = await Shift.find({ employee: e._id, date });
  if (same.some((s) => toMin(startTime) < toMin(s.endTime) && toMin(endTime) > toMin(s.startTime))) throw ApiError.conflict('This overlaps another shift of the same person');
  const s = await Shift.create({ restaurant: e.restaurant, branch: e.branch, employee: e._id, date, startTime, endTime, note });
  return { _id: s._id, userId: u._id, name: u.name, date, startTime, endTime, note };
}

export async function listShifts(actor, q) {
  const b = await resolveBranch(actor, q.branch);
  const items = await Shift.find({ branch: b._id, date: { $gte: q.from, $lte: q.to } }).sort({ date: 1, startTime: 1 }).populate({ path: 'employee', select: 'user', populate: { path: 'user', select: 'name role' } });
  return items.map((s) => ({ _id: s._id, userId: s.employee?.user?._id, name: s.employee?.user?.name, role: s.employee?.user?.role, date: s.date, startTime: s.startTime, endTime: s.endTime, note: s.note }));
}

export async function deleteShift(actor, id) {
  const s = await Shift.findOne({ _id: id, restaurant: actor.restaurant });
  if (!s) throw ApiError.notFound('Shift not found');
  await resolveBranch(actor, s.branch);
  await s.deleteOne();
  return { deleted: true };
}

export async function myShifts(user, q) {
  const { e } = await selfEmployee(user);
  const items = await Shift.find({ employee: e._id, date: { $gte: q.from, $lte: q.to } }).sort({ date: 1, startTime: 1 });
  return items.map((s) => ({ _id: s._id, date: s.date, startTime: s.startTime, endTime: s.endTime, note: s.note }));
}

// ---------------------------------------------------------------------------------------------
// Leave
// ---------------------------------------------------------------------------------------------
const leaveView = (l, who) => ({ _id: l._id, from: l.from, to: l.to, days: l.days, reason: l.reason, status: l.status, requestedAt: l.requestedAt, decidedAt: l.decidedAt, decisionNote: l.decisionNote, ...(who && { user: who }) });

export async function requestLeave(user, { from, to, reason }) {
  const { e } = await selfEmployee(user);
  const tz = await tzOf(e.restaurant);
  if (to < from) throw ApiError.badRequest('The end date is before the start date');
  if (from < dayOf(new Date(), tz)) throw ApiError.badRequest('Leave cannot start in the past');
  const days = eachDay(from, to);
  if (days.length > 31) throw ApiError.badRequest('Leave longer than 31 days needs to be split');
  if (e.leaves.some((l) => l.status !== 'rejected' && from <= l.to && to >= l.from)) throw ApiError.conflict('You already have leave on some of these days');
  e.leaves.push({ from, to, days: days.length, reason });
  await e.save();
  return leaveView(e.leaves.at(-1));
}

export async function myLeaves(user) {
  const { e } = await selfEmployee(user);
  return [...e.leaves].sort((a, b) => b.requestedAt - a.requestedAt).map((l) => leaveView(l));
}

export async function listLeaves(actor, q) {
  const b = await resolveBranch(actor, q.branch);
  await syncBranchEmployees(b);
  const emps = await Employee.find({ branch: b._id }).populate('user', 'name role');
  const out = [];
  for (const e of emps) for (const l of e.leaves) if (!q.status || l.status === q.status) out.push(leaveView(l, { _id: e.user?._id, name: e.user?.name, role: e.user?.role }));
  return out.sort((a, b2) => b2.requestedAt - a.requestedAt);
}

/** Approving writes a "leave" attendance entry for every day, so payroll and the roster stay consistent. */
export async function decideLeave(actor, { userId, leaveId, status, note }) {
  const u = await staffUser(actor, userId);
  if (String(u._id) === String(actor._id)) throw ApiError.forbidden('You cannot decide your own leave');
  const e = await ensureEmployee(u);
  const claimed = await Employee.findOneAndUpdate({ _id: e._id, leaves: { $elemMatch: { _id: leaveId, status: 'pending' } } }, { $set: { 'leaves.$.status': status, 'leaves.$.decidedBy': actor._id, 'leaves.$.decidedAt': new Date(), 'leaves.$.decisionNote': note } }, { new: true });
  if (!claimed) throw ApiError.conflict('This leave request was already decided or does not exist');
  const l = claimed.leaves.id(leaveId);
  if (status === 'approved') {
    for (const day of eachDay(l.from, l.to)) {
      await Attendance.updateOne({ employee: e._id, date: day }, { $set: { status: 'leave', source: 'leave', markedBy: actor._id }, $unset: { checkIn: 1, checkOut: 1 }, $setOnInsert: { restaurant: e.restaurant, branch: e.branch } }, { upsert: true });
    }
  }
  return leaveView(l, { _id: u._id, name: u.name });
}

// ---------------------------------------------------------------------------------------------
// Payroll
// ---------------------------------------------------------------------------------------------
/** Pay = monthly salary less a day's share for each recorded absence (half a day for a half-day). Unmarked days count as worked. */
export async function payrollPreview(actor, { branch, month }) {
  const b = await resolveBranch(actor, branch);
  const total = daysInMonth(month);
  await syncBranchEmployees(b);
  const emps = await Employee.find({ branch: b._id }).populate('user', 'name role isActive');
  const att = await Attendance.find({ branch: b._id, date: { $gte: `${month}-01`, $lte: `${month}-31` } }).lean();
  const rows = emps.filter((e) => e.user).map((e) => {
    const mine = att.filter((a) => String(a.employee) === String(e._id));
    const count = (s) => mine.filter((a) => a.status === s).length;
    const absent = count('absent'); const half = count('half_day');
    const payable = Math.max(0, Math.round((e.salary * (total - absent - 0.5 * half)) / total));
    const paid = e.salaryRecords.find((r) => r.month === month);
    return { user: personView(e.user), salary: e.salary, daysInMonth: total, present: count('present'), halfDays: half, leave: count('leave'), absent, payable, paid: paid ? { amount: paid.amount, paidOn: paid.paidOn, note: paid.note } : null };
  });
  return { month, rows, totals: { payable: rows.reduce((a, r) => a + r.payable, 0), paid: rows.reduce((a, r) => a + (r.paid?.amount || 0), 0) } };
}

export async function paySalary(actor, { userId, month, amount, note }) {
  const u = await staffUser(actor, userId);
  const e = await ensureEmployee(u);
  const tz = await tzOf(e.restaurant);
  if (month > monthOf(dayOf(new Date(), tz))) throw ApiError.badRequest('You cannot pay a future month');
  const claimed = await Employee.updateOne({ _id: e._id, 'salaryRecords.month': { $ne: month } }, { $push: { salaryRecords: { month, amount, paidOn: new Date(), note, paidBy: actor._id } } });
  if (!claimed.modifiedCount) throw ApiError.conflict(`Salary for ${month} was already recorded`);
  // the same payment becomes a salary expense, so the finance reports (Phase 8) include it
  await Expense.create({ restaurant: e.restaurant, branch: e.branch, category: 'salary', source: 'salary', title: `Salary ${month} - ${u.name}`, amount, date: new Date(), paymentMethod: 'bank', createdBy: actor._id });
  return { month, amount, paidOn: new Date() };
}

// ---------------------------------------------------------------------------------------------
// Detail, tables, performance, activity
// ---------------------------------------------------------------------------------------------
export async function employeeDetail(actor, userId) {
  const u = await staffUser(actor, userId);
  const e = await ensureEmployee(u);
  const tz = await tzOf(e.restaurant);
  const month = monthOf(dayOf(new Date(), tz));
  const [att, tables, activity] = await Promise.all([
    Attendance.find({ employee: e._id, date: { $gte: `${month}-01`, $lte: `${month}-31` } }).sort({ date: -1 }),
    Table.find({ branch: e.branch, assignedWaiter: u._id }).select('number').sort({ number: 1 }).lean(),
    AuditLog.find({ actor: u._id }).sort({ createdAt: -1 }).limit(25).select('action entity createdAt').lean(),
  ]);
  return {
    user: personView(u), profile: profileView(e), month, attendance: att.map(attView),
    leaves: [...e.leaves].sort((a, b) => b.requestedAt - a.requestedAt).map((l) => leaveView(l)),
    salaryRecords: [...e.salaryRecords].sort((a, b) => (a.month < b.month ? 1 : -1)),
    tables: tables.map((t) => ({ _id: t._id, number: t.number })), activity,
  };
}

/** Sets exactly which tables this waiter looks after, through the same rules as the floor plan (live sessions follow). */
export async function setAssignedTables(actor, userId, tableIds) {
  const u = await staffUser(actor, userId);
  if (u.role !== ROLES.WAITER) throw ApiError.badRequest('Tables are assigned to waiters');
  const e = await ensureEmployee(u);
  const wanted = new Set(tableIds.map(String));
  const mine = await Table.find({ branch: e.branch, assignedWaiter: u._id }).select('_id').lean();
  const owned = new Set(mine.map((t) => String(t._id)));
  const valid = await Table.find({ _id: { $in: tableIds }, branch: e.branch }).select('_id').lean();
  if (valid.length !== wanted.size) throw ApiError.badRequest('One of the tables is not in this person\'s branch');
  for (const id of wanted) if (!owned.has(id)) await assignWaiter(actor, id, u._id);
  for (const id of owned) if (!wanted.has(id)) await assignWaiter(actor, id, null);
  await Employee.updateOne({ _id: e._id }, { assignedTables: [...wanted] });
  return employeeDetail(actor, userId).then((d) => d.tables);
}

export async function performance(actor, q) {
  const b = await resolveBranch(actor, q.branch);
  const from = zonedDayStart(q.from, await tzOf(b.restaurant));
  const to = new Date(zonedDayStart(q.to, await tzOf(b.restaurant)).getTime() + 86400_000);
  const users = await User.find({ restaurant: b.restaurant, role: { $in: STAFF }, branches: b._id }).select('name role').lean();
  const orders = await Order.find({ branch: b._id, createdAt: { $gte: from, $lt: to }, status: { $ne: 'cancelled' } }).select('createdBy statusHistory readyAt totals').lean();
  const pays = await Payment.find({ branch: b._id, createdAt: { $gte: from, $lt: to }, status: { $in: ['captured', 'partially_refunded', 'refunded'] }, receivedBy: { $ne: null } }).select('receivedBy amount').lean();
  const att = await Attendance.find({ branch: b._id, date: { $gte: q.from, $lte: q.to } }).populate('employee', 'user').lean();
  return users.map((u) => {
    const id = String(u._id);
    const taken = orders.filter((o) => String(o.createdBy) === id);
    const servedEntries = orders.map((o) => ({ o, h: o.statusHistory.find((x) => x.status === 'served' && String(x.by) === id) })).filter((x) => x.h);
    const waits = servedEntries.filter((x) => x.o.readyAt).map((x) => (new Date(x.h.at) - new Date(x.o.readyAt)) / 60000);
    const myPays = pays.filter((p) => String(p.receivedBy) === id);
    const days = att.filter((a) => String(a.employee?.user) === id);
    return {
      user: { _id: u._id, name: u.name, role: u.role },
      ordersTaken: taken.length, salesTaken: taken.reduce((a, o) => a + (o.totals?.grandTotal || 0), 0),
      ordersServed: servedEntries.length, avgServeMin: waits.length ? Math.round((waits.reduce((a, x) => a + x, 0) / waits.length) * 10) / 10 : null,
      paymentsTaken: myPays.length, amountCollected: myPays.reduce((a, p) => a + p.amount, 0),
      daysPresent: days.filter((a) => a.status === 'present' || a.status === 'half_day').length, daysAbsent: days.filter((a) => a.status === 'absent').length,
    };
  }).sort((a, b2) => (b2.ordersServed + b2.ordersTaken + b2.paymentsTaken) - (a.ordersServed + a.ordersTaken + a.paymentsTaken));
}
