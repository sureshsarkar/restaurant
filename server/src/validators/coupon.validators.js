import { z } from 'zod';
import { objectId, pageQuery } from './common.js';
import { paise } from './common2.js';

const body = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9_-]{3,20}$/, 'Code: 3-20 letters, digits, - or _'),
  description: z.string().trim().max(200),
  kind: z.enum(['percent', 'flat', 'first_order', 'bogo', 'combo', 'happy_hour', 'festival']),
  value: z.number().int().min(0).max(100_000_000),
  maxDiscount: paise.nullable(),
  minOrderValue: paise,
  validFrom: z.coerce.date().nullable(),
  validTo: z.coerce.date().nullable(),
  happyHour: z.object({ startHour: z.number().int().min(0).max(23), endHour: z.number().int().min(0).max(24), days: z.array(z.number().int().min(0).max(6)).max(7) }),
  bogo: z.object({ buyItem: objectId, getItem: objectId }),
  comboItems: z.array(z.object({ menuItem: objectId, quantity: z.number().int().min(1).max(10) })).min(2).max(10),
  usageLimit: z.number().int().min(1).nullable(),
  perCustomerLimit: z.number().int().min(1).nullable(),
  branches: z.array(objectId).max(50),
  isActive: z.boolean(),
});

const rules = (b) => {
  if (b.kind === undefined) return true;
  if (['percent', 'festival', 'first_order', 'happy_hour'].includes(b.kind) && !(b.value >= 1 && b.value <= 100)) return false;
  if (['flat', 'combo'].includes(b.kind) && !(b.value >= 1)) return false;
  if (b.kind === 'happy_hour' && !b.happyHour) return false;
  if (b.kind === 'bogo' && !b.bogo) return false;
  if (b.kind === 'combo' && !b.comboItems) return false;
  if (b.validFrom && b.validTo && b.validTo < b.validFrom) return false;
  return true;
};
const msg = { message: 'Invalid coupon rules for this type (check value, window and required items)' };

export const createCouponSchema = { body: body.partial().required({ code: true, kind: true, value: true }).refine(rules, msg) };
export const updateCouponSchema = { params: z.object({ id: objectId }), body: body.omit({ code: true }).partial().refine(rules, msg) };
export const listCouponSchema = { query: z.object({ ...pageQuery, active: z.enum(['true', 'false']).optional() }) };
