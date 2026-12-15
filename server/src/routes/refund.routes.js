import { Router } from 'express';
import { PERMISSIONS as P } from '@rms/shared';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { listRefundsSchema, refundSchema } from '../validators/payment.validators.js';
import * as c from '../controllers/refund.controller.js';

const r = Router();
r.use(authenticate);
r.get('/', authorize(P.PAYMENTS_READ), validate(listRefundsSchema), c.list);
r.post('/', authorize(P.REFUNDS_MANAGE), validate(refundSchema), c.create);
export default r;
