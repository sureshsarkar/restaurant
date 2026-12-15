import { z } from 'zod';
import { objectId } from './common.js';

export const boardSchema = {
  query: z.object({
    branch: objectId.optional(),
    station: z.string().regex(/^[a-z0-9_-]{2,20}$/).optional(),
    status: z.string().regex(/^[a-z]+(,[a-z]+)*$/).optional(),
  }),
};
export const ticketStatusSchema = { params: z.object({ id: objectId }), body: z.object({ status: z.enum(['new', 'preparing', 'ready']) }) };
export const prioritySchema = { params: z.object({ id: objectId }), body: z.object({ priority: z.enum(['normal', 'high', 'urgent']) }) };
