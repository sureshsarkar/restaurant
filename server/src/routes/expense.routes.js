import { Router } from 'express';
import { PERMISSIONS as P } from '@rms/shared';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import * as v from '../validators/analytics.validators.js';
import * as c from '../controllers/expense.controller.js';

const r = Router();
r.use(authenticate, authorize(P.EXPENSES_MANAGE));
r.get('/', validate(v.expenseListQuery), c.list);
r.post('/', validate(v.expenseCreate), c.create);
r.patch('/:id', validate(v.expenseUpdate), c.update);
r.post('/:id/void', validate(v.expenseVoid), c.voidIt);
export default r;
