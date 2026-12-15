import * as svc from '../services/employee.service.js';
import { audit } from '../services/audit.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const send = (res, data, status = 200) => res.status(status).json({ success: true, data });
const aud = (req, action, entity, entityId, meta) => audit(req, action, { entity, entityId, meta });

export const list = asyncHandler(async (req, res) => send(res, await svc.listEmployees(req.user, req.query)));
export const detail = asyncHandler(async (req, res) => send(res, await svc.employeeDetail(req.user, req.params.userId)));
export const profile = asyncHandler(async (req, res) => { const r = await svc.updateProfile(req.user, req.params.userId, req.body); aud(req, 'employee.profile.update', 'User', req.params.userId, { fields: Object.keys(req.body) }); send(res, r); });
export const tables = asyncHandler(async (req, res) => { const r = await svc.setAssignedTables(req.user, req.params.userId, req.body.tables); aud(req, 'employee.tables.assign', 'User', req.params.userId, { count: req.body.tables.length }); send(res, r); });

export const checkIn = asyncHandler(async (req, res) => send(res, await svc.checkIn(req.user), 201));
export const checkOut = asyncHandler(async (req, res) => send(res, await svc.checkOut(req.user)));
export const myAttendance = asyncHandler(async (req, res) => send(res, await svc.myAttendance(req.user, req.query)));
export const myShifts = asyncHandler(async (req, res) => send(res, await svc.myShifts(req.user, req.query)));
export const myLeaves = asyncHandler(async (req, res) => send(res, await svc.myLeaves(req.user)));
export const requestLeave = asyncHandler(async (req, res) => send(res, await svc.requestLeave(req.user, req.body), 201));

export const mark = asyncHandler(async (req, res) => { const r = await svc.markAttendance(req.user, req.body); aud(req, 'employee.attendance.mark', 'User', req.body.userId, { date: req.body.date, status: req.body.status }); send(res, r); });
export const attendance = asyncHandler(async (req, res) => send(res, await svc.listAttendance(req.user, req.query)));
export const shifts = asyncHandler(async (req, res) => send(res, await svc.listShifts(req.user, req.query)));
export const createShift = asyncHandler(async (req, res) => { const r = await svc.createShift(req.user, req.body); aud(req, 'employee.shift.create', 'Shift', r._id, { date: r.date }); send(res, r, 201); });
export const deleteShift = asyncHandler(async (req, res) => send(res, await svc.deleteShift(req.user, req.params.id)));
export const leaves = asyncHandler(async (req, res) => send(res, await svc.listLeaves(req.user, req.query)));
export const decideLeave = asyncHandler(async (req, res) => { const r = await svc.decideLeave(req.user, req.body); aud(req, 'employee.leave.decide', 'User', req.body.userId, { status: req.body.status }); send(res, r); });
export const payroll = asyncHandler(async (req, res) => send(res, await svc.payrollPreview(req.user, req.query)));
export const paySalary = asyncHandler(async (req, res) => { const r = await svc.paySalary(req.user, req.body); aud(req, 'employee.salary.pay', 'User', req.body.userId, { month: r.month, amount: r.amount }); send(res, r, 201); });
export const performance = asyncHandler(async (req, res) => send(res, await svc.performance(req.user, req.query)));
