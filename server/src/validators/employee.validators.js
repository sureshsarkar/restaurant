import { z } from 'zod';
import { objectId } from './common.js';

const branch = objectId.optional();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM');
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm');
const userParam = z.object({ userId: objectId });
const paise = z.number().int().min(0).max(10_000_000_00);

export const listSchema = { query: z.object({ branch }) };
export const profileSchema = { params: userParam, body: z.object({ employeeCode: z.string().trim().max(20).optional(), designation: z.string().trim().max(60).optional(), joinedOn: z.string().datetime().optional(), salary: paise.optional() }).refine((b) => Object.keys(b).length > 0, 'Nothing to change') };
export const userOnly = { params: userParam };
export const tablesSchema = { params: userParam, body: z.object({ tables: z.array(objectId).max(60) }) };
export const markSchema = { body: z.object({ userId: objectId, date: day, status: z.enum(['present', 'absent', 'half_day', 'leave']), checkIn: hhmm.optional(), checkOut: hhmm.optional(), note: z.string().trim().max(200).optional() }) };
export const attendanceQuery = { query: z.object({ branch, from: day, to: day, userId: objectId.optional() }) };
export const monthQuery = { query: z.object({ month: month.optional() }) };
export const rangeQuery = { query: z.object({ branch, from: day, to: day }) };
export const myRangeQuery = { query: z.object({ from: day, to: day }) };
export const shiftSchema = { body: z.object({ userId: objectId, date: day, startTime: hhmm, endTime: hhmm, note: z.string().trim().max(120).optional() }) };
export const idOnly = { params: z.object({ id: objectId }) };
export const leaveRequestSchema = { body: z.object({ from: day, to: day, reason: z.string().trim().min(3).max(200) }) };
export const leaveListQuery = { query: z.object({ branch, status: z.enum(['pending', 'approved', 'rejected']).optional() }) };
export const leaveDecisionSchema = { body: z.object({ userId: objectId, leaveId: objectId, status: z.enum(['approved', 'rejected']), note: z.string().trim().max(200).optional() }) };
export const payrollQuery = { query: z.object({ branch, month }) };
export const payrollPaySchema = { body: z.object({ userId: objectId, month, amount: paise.min(1), note: z.string().trim().max(200).optional() }) };
