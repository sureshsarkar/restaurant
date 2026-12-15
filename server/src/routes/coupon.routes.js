import { Router } from 'express';
import { PERMISSIONS as P } from '@rms/shared';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { idParam } from '../validators/common.js';
import { createCouponSchema, listCouponSchema, updateCouponSchema } from '../validators/coupon.validators.js';
import * as c from '../controllers/coupon.controller.js';

const r = Router();
r.use(authenticate, authorize(P.COUPONS_MANAGE));
r.get('/', validate(listCouponSchema), c.list);
r.post('/', validate(createCouponSchema), c.create);
r.patch('/:id', validate(updateCouponSchema), c.update);
r.delete('/:id', validate({ params: idParam }), c.remove);
export default r;
