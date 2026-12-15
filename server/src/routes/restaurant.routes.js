import { Router } from 'express';
import { PERMISSIONS as P } from '@rms/shared';
import * as c from '../controllers/restaurant.controller.js';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { updateRestaurantSchema, createRestaurantSchema } from '../validators/restaurant.validators.js';

const r = Router();
r.use(authenticate);
r.get('/me', c.me);
r.put('/me', authorize(P.SETTINGS_MANAGE), validate(updateRestaurantSchema), c.updateMe);
r.get('/', authorize(P.RESTAURANTS_MANAGE), c.listAll);
r.post('/', authorize(P.RESTAURANTS_MANAGE), validate(createRestaurantSchema), c.create);
export default r;
