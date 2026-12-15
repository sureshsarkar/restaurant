import { z } from 'zod';
import { objectId, idParam, phone } from './common.js';

const branch = objectId.optional();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const when = z.string().datetime({ offset: true });
const name = z.string().trim().min(1).max(80);
const guests = z.number().int().min(1).max(100);
const duration = z.number().int().min(30).max(360);

export const listSchema = { query: z.object({ branch, date: day.optional(), status: z.enum(['pending', 'confirmed', 'seated', 'cancelled', 'no_show', 'completed']).optional() }) };
export const availabilitySchema = { query: z.object({ branch, start: when, guests: z.coerce.number().int().min(1).max(100), durationMin: z.coerce.number().int().min(30).max(360).optional() }) };
export const createSchema = { body: z.object({ branch, customerName: name, phone, guests, start: when, durationMin: duration.optional(), table: objectId.optional(), notes: z.string().trim().max(300).optional() }) };
export const updateSchema = { params: idParam, body: z.object({ customerName: name.optional(), phone: phone.optional(), guests: guests.optional(), start: when.optional(), durationMin: duration.optional(), table: objectId.optional(), notes: z.string().trim().max(300).optional() }).refine((b) => Object.keys(b).length > 0, 'Nothing to change') };
export const cancelSchema = { params: idParam, body: z.object({ reason: z.string().trim().max(200).optional() }).default({}) };
export const idOnly = { params: idParam };
export const seatSchema = { params: idParam, body: z.object({ table: objectId.optional() }).default({}) };
export const walkInSchema = { body: z.object({ branch, customerName: name.optional(), phone: phone.optional(), guests, table: objectId.optional() }) };
export const waitlistAddSchema = { body: z.object({ branch, customerName: name, phone, guests, notes: z.string().trim().max(300).optional() }) };
export const waitlistListSchema = { query: z.object({ branch }) };
