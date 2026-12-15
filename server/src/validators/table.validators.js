import { z } from 'zod';
import { objectId } from './common.js';

const base = {
  number: z.number().int().min(1).max(9999),
  label: z.string().trim().max(40),
  capacity: z.number().int().min(1).max(50),
  area: z.string().trim().max(40),
  position: z.object({ x: z.number().min(0).max(5000), y: z.number().min(0).max(5000) }),
};
export const createTableSchema = { body: z.object({ branch: objectId.optional(), ...base }).partial().required({ number: true }) };
export const bulkTablesSchema = {
  body: z.object({
    branch: objectId.optional(),
    from: base.number, to: base.number, capacity: base.capacity.optional(), area: base.area.optional(),
  }).refine((b) => b.to >= b.from && b.to - b.from < 100, 'Range must be ascending and at most 100 tables'),
};
export const updateTableSchema = {
  params: z.object({ id: objectId }),
  body: z.object({
    ...base, isActive: z.boolean(), assignedWaiter: objectId.nullable(),
    status: z.enum(['available', 'reserved', 'unavailable']), // other states are driven by dining sessions
  }).partial(),
};
export const listTablesSchema = { query: z.object({ branch: objectId.optional(), all: z.enum(['true', 'false']).optional() }) };
export const qrPngSchema = { params: z.object({ id: objectId }), query: z.object({ size: z.coerce.number().int().min(128).max(2000).optional(), download: z.string().optional() }) };
export const qrPdfSchema = { params: z.object({ id: objectId }), query: z.object({ download: z.string().optional() }) };
export const bulkPdfSchema = {
  query: z.object({
    branch: objectId.optional(),
    ids: z.string().regex(/^[a-f0-9]{24}(,[a-f0-9]{24})*$/i).optional(),
    download: z.string().optional(),
  }),
};
export const publicTokenSchema = { params: z.object({ token: z.string().regex(/^[\w-]{16,64}$/) }) };
