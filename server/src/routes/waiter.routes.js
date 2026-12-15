import { Router } from 'express';
import { PERMISSIONS as P } from '@rms/shared';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import * as c from '../controllers/floor.controller.js';
import * as v from '../validators/floor.validators.js';

// Mounted at /api/waiter - dashboard data, customers' requests and the signed-in user's notifications.
const r = Router();
r.use(authenticate);
r.get('/overview', authorize(P.TABLES_READ, P.ORDERS_READ), validate(v.waiterQuery), c.waiterOverview);
r.get('/history', authorize(P.ORDERS_READ), validate(v.historySchema), c.waiterHistory);
r.get('/requests', authorize(P.ORDERS_READ), validate(v.requestListSchema), c.listRequests);
r.patch('/requests/:id', authorize(P.ORDERS_UPDATE), validate(v.requestUpdateSchema), c.updateRequest);
r.get('/notifications', validate(v.notificationsQuery), c.listNotifications);
r.post('/notifications/read', validate(v.notificationsRead), c.readNotifications);
export default r;
