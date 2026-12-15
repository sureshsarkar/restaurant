import { z } from 'zod';
import { objectId, phone, pageQuery } from './common.js';

const cartItem = z.object({
  menuItem: objectId,
  size: objectId.optional(),
  addOns: z.array(objectId).max(10).default([]),
  quantity: z.number().int().min(1).max(20),
  notes: z.string().trim().max(200).optional(),
});

const tip = z.object({ type: z.enum(['percent', 'amount']), value: z.number().min(0) }).optional();
const cart = {
  items: z.array(cartItem).min(1, 'Your cart is empty').max(30),
  couponCode: z.string().trim().min(2).max(30).optional(),
  tip,
  customerPhone: phone.optional(),
};

export const quoteSchema = { body: z.object(cart) };
export const placeOrderSchema = {
  body: z.object({
    ...cart,
    customerName: z.string().trim().min(1).max(60).optional(),
    specialInstructions: z.string().trim().max(300).optional(),
    paymentChoice: z.enum(['pay_now', 'pay_at_counter', 'pay_after_dining']).optional(),
  }),
  headers: z.object({ 'idempotency-key': z.string().trim().min(8, 'Idempotency-Key header is required').max(100) }).passthrough(),
};
export const joinSchema = { body: z.object({ token: z.string().regex(/^[\w-]{16,64}$/) }) };
export const cancelSchema = { params: z.object({ id: objectId }), body: z.object({ reason: z.string().trim().max(200).optional() }) };
export const requestSchema = { body: z.object({ type: z.enum(['waiter', 'water', 'bill', 'assistance']) }) };

export const staffListSchema = {
  query: z.object({ ...pageQuery, branch: objectId.optional(), status: z.string().regex(/^[a-z,]+$/).optional(), table: objectId.optional(), type: z.string().regex(/^[a-z_,]+$/).optional() }),
};
export const statusSchema = {
  params: z.object({ id: objectId }),
  body: z.object({ status: z.enum(['confirmed', 'preparing', 'ready', 'served', 'completed', 'cancelled']), reason: z.string().trim().max(200).optional() }),
};
