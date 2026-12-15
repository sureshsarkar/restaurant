import { Router } from 'express';
import { PERMISSIONS as P } from '@rms/shared';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import * as c from '../controllers/restaurant.controller.js';
import { updateSettingsSchema } from '../validators/restaurant.validators.js';

const r = Router();
r.use(authenticate);
r.get('/', c.settings); // any signed-in staff (kitchen/waiter need stations, tax, voice prefs)
r.put('/', authorize(P.SETTINGS_MANAGE), validate(updateSettingsSchema), c.updateSettings);
export default r;
