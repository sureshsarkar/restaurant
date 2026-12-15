import { Router } from 'express';
import { PERMISSIONS as P } from '@rms/shared';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { listPaymentsSchema, markReconciledSchema, reconcileSchema, recordSchema } from '../validators/payment.validators.js';
import * as c from '../controllers/payment.controller.js';

const r = Router();
r.use(authenticate);
r.get('/', authorize(P.PAYMENTS_READ), validate(listPaymentsSchema), c.list);
r.post('/', authorize(P.PAYMENTS_TAKE), validate(recordSchema), c.record);
r.get('/reconciliation', authorize(P.PAYMENTS_READ), validate(reconcileSchema), c.reconciliation);
r.post('/reconcile', authorize(P.PAYMENTS_TAKE), validate(markReconciledSchema), c.markReconciled);
r.post('/recover', authorize(P.PAYMENTS_TAKE), c.recover);
export default r;
