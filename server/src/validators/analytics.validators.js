import { z } from 'zod';
import { EXPENSE_CATEGORIES } from '@rms/shared';
import { objectId } from './common.js';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const branch = z.union([z.literal('all'), objectId]).optional(); // one branch id, or "all"
const range = { branch, from: day.optional(), to: day.optional() };
const gran = z.enum(['day', 'week', 'month', 'year']).optional();

export const overviewQuery = { query: z.object(range) };
export const seriesQuery = { query: z.object({ ...range, granularity: gran }) };
export const breakdownQuery = { query: z.object({ ...range, kind: z.enum(['categories', 'items', 'payments', 'hours', 'tables']), limit: z.coerce.number().int().min(1).max(100).optional() }) };
export const reportQuery = {
  params: z.object({ key: z.string().regex(/^[a-z-]{3,30}$/) }),
  query: z.object({ ...range, granularity: gran, format: z.enum(['json', 'csv', 'xlsx', 'pdf']).optional() }),
};

const paise = z.number().int().min(1).max(100_000_000_00);
const text = (n) => z.string().trim().max(n);
export const expenseListQuery = {
  query: z.object({
    ...range, category: z.enum(EXPENSE_CATEGORIES).optional(), source: z.enum(['manual', 'salary', 'purchase']).optional(), search: text(60).optional(),
    includeVoided: z.enum(['true', 'false']).optional().transform((v) => v === 'true'),
    page: z.coerce.number().int().min(1).optional(), limit: z.coerce.number().int().min(1).max(100).optional(),
  }),
};
export const expenseCreate = {
  body: z.object({ branch: objectId.optional(), category: z.enum(EXPENSE_CATEGORIES), title: text(120).min(2), vendor: text(80).optional(), note: text(300).optional(), amount: paise, date: day.optional(), paymentMethod: z.enum(['cash', 'upi', 'card', 'bank', 'cheque', 'other']).optional() }),
};
export const expenseUpdate = {
  params: z.object({ id: objectId }),
  body: z.object({ category: z.enum(EXPENSE_CATEGORIES).optional(), title: text(120).min(2).optional(), vendor: text(80).optional(), note: text(300).optional(), amount: paise.optional(), date: day.optional(), paymentMethod: z.enum(['cash', 'upi', 'card', 'bank', 'cheque', 'other']).optional() }).refine((b) => Object.keys(b).length > 0, 'Nothing to change'),
};
export const expenseVoid = { params: z.object({ id: objectId }), body: z.object({ reason: text(200).min(3) }) };
