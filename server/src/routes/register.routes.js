import { Router } from 'express';
import { PERMISSIONS as P } from '@rms/shared';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { idParam } from '../validators/common.js';
import * as c from '../controllers/floor.controller.js';
import * as v from '../validators/floor.validators.js';

// Mounted at /api/register - the cashier's till: open with a float, pay in / out, close with a count, reports.
const r = Router();
r.use(authenticate, authorize(P.REGISTER_MANAGE));
r.get('/current', validate(v.currentSchema), c.regCurrent);
r.post('/open', validate(v.openRegisterSchema), c.regOpen);
r.post('/movements', validate(v.movementSchema), c.regMovement);
r.post('/close', validate(v.closeRegisterSchema), c.regClose);
r.get('/daily', validate(v.dailySchema), c.regDaily);
r.get('/', validate(v.registerListSchema), c.regList);
r.get('/:id', validate({ params: idParam }), c.regGet);
export default r;
