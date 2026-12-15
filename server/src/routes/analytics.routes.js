import { Router } from 'express';
import { PERMISSIONS as P } from '@rms/shared';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import * as v from '../validators/analytics.validators.js';
import * as c from '../controllers/analytics.controller.js';

const r = Router();
r.use(authenticate, authorize(P.ANALYTICS_READ));
r.get('/overview', validate(v.overviewQuery), c.overview);
r.get('/sales', validate(v.seriesQuery), c.sales);
r.get('/revenue-vs-expenses', validate(v.seriesQuery), c.revenueExpenses);
r.get('/breakdown', validate(v.breakdownQuery), c.breakdown);
r.get('/branches', validate(v.overviewQuery), c.branches);
r.get('/reports', c.reportList);
r.get('/reports/:key', validate(v.reportQuery), c.report);
export default r;
