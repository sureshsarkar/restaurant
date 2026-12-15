import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';
import { validate } from '../middleware/validate.js';
import { tableSessionAuth } from '../middleware/tableSession.js';
import { publicResolve } from '../controllers/table.controller.js';
import * as c from '../controllers/public.controller.js';
import * as cust from '../controllers/customer.controller.js';
import { publicTokenSchema } from '../validators/table.validators.js';
import { idParam } from '../validators/common.js';
import { failSchema, guestInvoicePdfSchema, intentSchema, mockCompleteSchema, verifySchema } from '../validators/payment.validators.js';
import * as pay from '../controllers/payment.controller.js';
import * as inv from '../controllers/invoice.controller.js';
import { publicReviewSchema } from '../validators/customer.validators.js';
import { cancelSchema, placeOrderSchema, quoteSchema, requestSchema } from '../validators/order.validators.js';

const limiter = (limit) => rateLimit({ windowMs: 60_000, limit, standardHeaders: 'draft-7', legacyHeaders: false, skip: () => env.isTest && !process.env.TEST_RATE_LIMIT });

const r = Router();
r.get('/qr/:token', limiter(60), validate(publicTokenSchema), publicResolve);

// Bill link shared by email / WhatsApp: the long random token is the credential; links can be revoked by staff.
r.get('/shared-invoices/:token/pdf', limiter(30), inv.sharedPdf);

// Everything below requires a valid table-session token (header X-Table-Session).
r.use(limiter(120), tableSessionAuth);
r.get('/context', c.context);
r.get('/menu', c.menu);
r.post('/quote', validate(quoteSchema), c.quote);
r.post('/orders', limiter(20), validate(placeOrderSchema), c.placeOrder);
r.get('/orders', c.listOrders);
r.get('/orders/:id', validate({ params: idParam }), c.getOrder);
r.post('/orders/:id/cancel', validate(cancelSchema), c.cancelOrder);
r.get('/bill', pay.bill);
r.post('/payments/intent', limiter(20), validate(intentSchema), pay.createIntent);
r.post('/payments/verify', limiter(30), validate(verifySchema), pay.verify);
r.post('/payments/failed', limiter(30), validate(failSchema), pay.reportFailure);
r.post('/payments/mock-complete', limiter(30), validate(mockCompleteSchema), pay.mockComplete);
r.get('/payments/:id', validate({ params: idParam }), pay.getPayment);
r.get('/invoices/:id/pdf', validate(guestInvoicePdfSchema), pay.guestInvoicePdf);
r.post('/requests', validate(requestSchema), c.serviceRequest);
r.post('/reviews', limiter(10), validate(publicReviewSchema), cust.publicReview);
export default r;
