import { z } from 'zod';
import { objectId, idParam, pageQuery } from './common.js';

const branch = objectId.optional();
const qty = z.number().positive().max(1_000_000).refine((n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6, 'At most 3 decimals');
const qty0 = z.number().min(0).max(1_000_000).refine((n) => Math.abs(n * 1000 - Math.round(n * 1000)) < 1e-6, 'At most 3 decimals');
const paise = z.number().int().min(0).max(10_000_000_00);
const unit = z.enum(['kg', 'g', 'l', 'ml', 'pcs']);
const name = z.string().trim().min(1).max(80);
const reason = z.string().trim().min(3).max(200);

export const stockQuery = { query: z.object({ branch, search: z.string().max(60).optional(), status: z.enum(['ok', 'low', 'out', 'attention']).optional(), includeArchived: z.coerce.boolean().optional() }) };
export const branchQuery = { query: z.object({ branch }) };
export const createIngredientSchema = { body: z.object({ name, unit, purchasePrice: paise.optional(), supplier: objectId.nullable().optional() }) };
export const updateIngredientSchema = { params: idParam, body: z.object({ name: name.optional(), unit: unit.optional(), purchasePrice: paise.optional(), supplier: objectId.nullable().optional(), isActive: z.boolean().optional() }).refine((b) => Object.keys(b).length > 0, 'Nothing to change') };
export const reorderSchema = { params: z.object({ ingredientId: objectId }), body: z.object({ branch, reorderLevel: qty0 }) };
export const adjustSchema = { body: z.object({ branch, ingredient: objectId, newQuantity: qty0, reason }) };
export const wastageSchema = { body: z.object({ branch, ingredient: objectId, quantity: qty, reason }) };
export const movementsQuery = { query: z.object({ branch, ingredient: objectId.optional(), type: z.enum(['purchase', 'consumption', 'adjustment', 'wastage']).optional(), from: z.string().datetime().optional(), to: z.string().datetime().optional(), ...pageQuery }) };
export const supplierSchema = { body: z.object({ name, contactPerson: z.string().trim().max(80).optional(), phone: z.string().trim().max(20).optional(), email: z.string().trim().email().max(120).optional().or(z.literal('')), gstin: z.string().trim().toUpperCase().regex(/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/, 'Invalid GSTIN').optional().or(z.literal('')), address: z.string().trim().max(300).optional(), isActive: z.boolean().optional() }) };
export const supplierUpdateSchema = { params: idParam, body: supplierSchema.body.partial() };
const poLine = z.object({ ingredient: objectId, quantity: qty, unitPrice: paise, expiryDate: z.string().datetime().optional() });
export const createPurchaseSchema = { body: z.object({ branch, supplier: objectId, lines: z.array(poLine).min(1).max(100), note: z.string().trim().max(300).optional(), expectedOn: z.string().datetime().optional(), status: z.enum(['draft', 'ordered']).optional() }) };
export const updatePurchaseSchema = { params: idParam, body: z.object({ supplier: objectId.optional(), lines: z.array(poLine).min(1).max(100).optional(), note: z.string().trim().max(300).optional(), expectedOn: z.string().datetime().optional() }) };
export const purchaseListQuery = { query: z.object({ branch, status: z.enum(['draft', 'ordered', 'received', 'cancelled']).optional(), ...pageQuery }) };
export const recipeSchema = { params: z.object({ menuItemId: objectId }), body: z.object({ deductAt: z.enum(['confirmed', 'preparing', 'ready']).optional(), lines: z.array(z.object({ ingredient: objectId, quantity: qty, size: z.string().trim().max(40).optional() })).min(1).max(40) }) };
export const recipeParam = { params: z.object({ menuItemId: objectId }) };
export const reportQuery = { query: z.object({ branch, from: z.string().datetime().optional(), to: z.string().datetime().optional(), days: z.coerce.number().int().min(1).max(365).optional() }) };
