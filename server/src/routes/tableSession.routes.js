import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { validate } from '../middleware/validate.js';
import { join } from '../controllers/public.controller.js';
import { joinSchema } from '../validators/order.validators.js';

const r = Router();
r.post('/join', rateLimit({ windowMs: 60_000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false, skip: () => env.isTest && !process.env.TEST_RATE_LIMIT }), validate(joinSchema), join);
export default r;
