import { Router } from 'express';
import { PERMISSIONS as P } from '@rms/shared';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { idParam } from '../validators/common.js';
import { boardSchema, prioritySchema, ticketStatusSchema } from '../validators/kitchen.validators.js';
import * as c from '../controllers/kitchen.controller.js';

const r = Router();
r.use(authenticate);
r.get('/board', authorize(P.KITCHEN_VIEW), validate(boardSchema), c.board);
r.get('/tickets/:id/kot', authorize(P.KITCHEN_VIEW), validate({ params: idParam }), c.kot);
r.patch('/tickets/:id/status', authorize(P.KITCHEN_UPDATE), validate(ticketStatusSchema), c.setStatus);
r.patch('/tickets/:id/priority', authorize(P.KITCHEN_UPDATE), validate(prioritySchema), c.setPriority);
export default r;
