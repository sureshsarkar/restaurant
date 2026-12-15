import { Router } from 'express';
import { PERMISSIONS as P } from '@rms/shared';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import * as v from '../validators/customer.validators.js';
import * as c from '../controllers/customer.controller.js';

const r = Router();
r.use(authenticate);
const read = authorize(P.CUSTOMERS_READ);
const manage = authorize(P.CUSTOMERS_MANAGE);

r.get('/', read, validate(v.listSchema), c.list);
r.get('/lookup', read, validate(v.lookupSchema), c.lookup);
r.get('/analytics', read, validate(v.analyticsSchema), c.analytics);
r.get('/reviews', read, validate(v.reviewsQuery), c.reviews);
r.patch('/reviews/:id', manage, validate(v.reviewVisibleSchema), c.reviewVisible);
r.get('/:id', read, validate({ params: v.idOnlyParams }), c.detail);
r.patch('/:id', manage, validate(v.updateSchema), c.update);
r.post('/:id/points', manage, validate(v.adjustSchema), c.adjust);
r.delete('/:id', manage, validate({ params: v.idOnlyParams }), c.forget);
export default r;
