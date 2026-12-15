import { z } from 'zod';
import { objectId, phone } from './common.js';

const branchQ = z.object({ branch: objectId.optional() });
const paise = z.number().int().min(0).max(100_000_000_00);
const cartItem = z.object({
  menuItem: objectId,
  size: objectId.optional(),
  addOns: z.array(objectId).max(10).default([]),
  quantity: z.number().int().min(1).max(50),
  notes: z.string().trim().max(200).optional(),
});

export const floorSchema = { query: branchQ };
export const idOnly = { params: z.object({ id: objectId }) };
export const transferSchema = { body: z.object({ from: objectId, to: objectId }) };
export const mergeSchema = { body: z.object({ primary: objectId, tables: z.array(objectId).min(1).max(9) }) };
export const closeSessionSchema = { params: z.object({ id: objectId }), body: z.object({ note: z.string().trim().max(200).optional() }).default({}) };
export const assignSchema = { params: z.object({ id: objectId }), body: z.object({ waiter: objectId.nullable() }) };
export const cleaningSchema = { params: z.object({ id: objectId }), body: z.object({ needed: z.boolean() }) };
export const reserveSchema = { params: z.object({ id: objectId }), body: z.object({ reserved: z.boolean() }) };

export const staffOrderSchema = {
  body: z.object({
    branch: objectId.optional(),
    type: z.enum(['dine_in', 'takeaway', 'counter', 'delivery']).default('dine_in'),
    tableId: objectId.optional(),
    items: z.array(cartItem).min(1, 'Add at least one item').max(60),
    customerName: z.string().trim().min(1).max(60).optional(),
    customerPhone: phone.optional(),
    deliveryAddress: z.string().trim().min(5).max(300).optional(),
    specialInstructions: z.string().trim().max(300).optional(),
    couponCode: z.string().trim().min(2).max(30).optional(),
    tip: z.object({ type: z.enum(['percent', 'amount']), value: z.number().min(0) }).optional(),
    discount: z.object({ type: z.enum(['percent', 'amount']), value: z.number().positive().max(100_000_000), reason: z.string().trim().max(120) }).optional(),
    redeemPoints: z.number().int().min(1).max(1_000_000).optional(),
  }),
  headers: z.object({ 'idempotency-key': z.string().trim().min(8, 'Idempotency-Key header is required').max(100) }).passthrough(),
};

export const staffQuoteSchema = { body: staffOrderSchema.body.omit({ type: true, tableId: true }).extend({ discount: z.object({ type: z.enum(['percent', 'amount']), value: z.number().positive().max(100_000_000), reason: z.string().trim().max(120).optional() }).optional() }).partial({ items: true }).required({ items: true }) };

export const waiterQuery = { query: z.object({ branch: objectId.optional(), scope: z.enum(['mine', 'all']).optional() }) };
export const historySchema = { query: z.object({ branch: objectId.optional(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }) };
export const requestListSchema = { query: z.object({ branch: objectId.optional(), status: z.string().regex(/^[a-z,]+$/).optional() }) };
export const requestUpdateSchema = { params: z.object({ id: objectId }), body: z.object({ status: z.enum(['acknowledged', 'done']) }) };
export const notificationsQuery = { query: z.object({ branch: objectId.optional(), limit: z.coerce.number().int().min(1).max(100).optional() }) };
export const notificationsRead = { body: z.object({ ids: z.array(objectId).max(100).optional() }).default({}) };

export const openRegisterSchema = { body: z.object({ branch: objectId.optional(), openingCash: paise }) };
export const movementSchema = { body: z.object({ branch: objectId.optional(), type: z.enum(['pay_in', 'pay_out']), amount: z.number().int().min(100).max(100_000_000_00), reason: z.string().trim().min(2).max(120) }) };
export const closeRegisterSchema = { body: z.object({ branch: objectId.optional(), countedCash: paise, note: z.string().trim().max(300).optional() }) };
export const registerListSchema = { query: z.object({ branch: objectId.optional(), cashier: objectId.optional(), status: z.enum(['open', 'closed']).optional(), from: z.string().optional(), to: z.string().optional(), page: z.coerce.number().int().min(1).optional(), limit: z.coerce.number().int().min(1).max(100).optional() }) };
export const dailySchema = { query: z.object({ branch: objectId.optional(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional() }) };
export const currentSchema = { query: branchQ };
