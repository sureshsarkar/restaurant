import { z } from 'zod';
import { objectId, pageQuery } from './common.js';
import { MANUAL_METHODS } from '../services/payment.service.js';

const money = z.number().int().min(1).max(100_000_000);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const key = z.object({ 'idempotency-key': z.string().trim().min(8).max(100).optional() }).passthrough();

// ---- guest
export const intentSchema = { body: z.object({ orderIds: z.array(objectId).min(1).max(30).optional(), amount: money.optional() }), headers: key };
export const verifySchema = { body: z.object({ gatewayOrderId: z.string().trim().min(5).max(80), paymentId: z.string().trim().min(5).max(80), signature: z.string().trim().min(10).max(200) }) };
export const failSchema = { body: z.object({ gatewayOrderId: z.string().trim().min(5).max(80), reason: z.string().trim().max(150).optional() }) };
export const mockCompleteSchema = { body: z.object({ paymentId: objectId, outcome: z.enum(['success', 'failure']) }) };
export const guestInvoicePdfSchema = { params: z.object({ id: objectId }), query: z.object({ format: z.enum(['a4', '80mm', '58mm']).optional() }) };

// ---- staff
export const recordSchema = {
  body: z.object({ orderIds: z.array(objectId).min(1).max(30), amount: money.optional(), method: z.enum(MANUAL_METHODS), reference: z.string().trim().max(60).optional() }),
  headers: key,
};
export const listPaymentsSchema = {
  query: z.object({ ...pageQuery, branch: objectId.optional(), status: z.enum(['created', 'pending', 'captured', 'failed', 'refunded', 'partially_refunded']).optional(), method: z.string().max(30).optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional() }),
};
export const reconcileSchema = { query: z.object({ branch: objectId.optional(), from: day.optional(), to: day.optional() }) };
export const markReconciledSchema = { body: z.object({ ids: z.array(objectId).min(1).max(200) }) };

export const refundSchema = {
  body: z.object({ paymentId: objectId, amount: money.optional(), orderId: objectId.optional(), reason: z.string().trim().min(3, 'Please give a reason').max(200) }),
  headers: key,
};
export const listRefundsSchema = { query: z.object({ ...pageQuery, branch: objectId.optional(), status: z.enum(['pending', 'processed', 'failed']).optional() }) };

export const listInvoicesSchema = {
  query: z.object({ ...pageQuery, branch: objectId.optional(), type: z.enum(['invoice', 'credit_note']).optional(), q: z.string().trim().max(60).optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional() }),
};
export const createInvoiceSchema = { body: z.object({ orderIds: z.array(objectId).min(1).max(30) }) };
export const invoicePdfSchema = { params: z.object({ id: objectId }), query: z.object({ format: z.enum(['a4', '80mm', '58mm']).optional(), download: z.enum(['0', '1']).optional() }) };
export const emailInvoiceSchema = { params: z.object({ id: objectId }), body: z.object({ to: z.string().trim().toLowerCase().email().max(254).optional() }) };
