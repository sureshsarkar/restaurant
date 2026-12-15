import { z } from 'zod';
import { objectId, idParam, pageQuery, phone } from './common.js';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD');
const branch = objectId.optional();
export const idOnlyParams = idParam;

export const listSchema = { query: z.object({ search: z.string().trim().max(60).optional(), tier: z.enum(['none', 'silver', 'gold', 'platinum']).optional(), sort: z.enum(['recent', 'spent', 'points', 'orders']).optional(), ...pageQuery }) };
export const lookupSchema = { query: z.object({ phone }) };
export const updateSchema = { params: idParam, body: z.object({ name: z.string().trim().min(1).max(80).optional(), email: z.string().trim().toLowerCase().email().max(120).or(z.literal('')).optional(), birthday: day.nullable().optional(), marketingConsent: z.boolean().optional(), discountPercent: z.number().min(0).max(50).optional() }).refine((b) => Object.keys(b).length > 0, 'Nothing to change') };
export const adjustSchema = { params: idParam, body: z.object({ points: z.number().int().refine((n) => n !== 0, 'Enter a number of points').refine((n) => Math.abs(n) <= 100000), reason: z.string().trim().min(3).max(200) }) };
export const analyticsSchema = { query: z.object({ from: day, to: day }) };
export const reviewsQuery = { query: z.object({ branch, kind: z.enum(['order', 'item']).optional(), rating: z.coerce.number().int().min(1).max(5).optional(), menuItem: objectId.optional(), ...pageQuery }) };
export const reviewVisibleSchema = { params: idParam, body: z.object({ isVisible: z.boolean() }) };
export const publicReviewSchema = { body: z.object({ orderId: objectId, rating: z.number().int().min(1).max(5), comment: z.string().trim().max(500).optional(), items: z.array(z.object({ menuItem: objectId, rating: z.number().int().min(1).max(5) })).max(30).optional() }) };
