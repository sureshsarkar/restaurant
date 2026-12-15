import { Router } from 'express';
import { PERMISSIONS as P } from '@rms/shared';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { idParam } from '../validators/common.js';
import { staffListSchema, statusSchema } from '../validators/order.validators.js';
import * as c from '../controllers/order.controller.js';
import * as f from '../controllers/floor.controller.js';
import { staffOrderSchema, staffQuoteSchema } from '../validators/floor.validators.js';

const r = Router();
r.use(authenticate);
r.post('/staff/quote', authorize(P.ORDERS_CREATE), validate(staffQuoteSchema), f.staffQuote);
r.post('/staff', authorize(P.ORDERS_CREATE), validate(staffOrderSchema), f.staffOrder); // waiter / POS order entry
r.get('/', authorize(P.ORDERS_READ), validate(staffListSchema), c.list);
r.get('/:id', authorize(P.ORDERS_READ), validate({ params: idParam }), c.get);
r.patch('/:id/status', validate(statusSchema), c.setStatus); // per-status permission is enforced in the service
export default r;
