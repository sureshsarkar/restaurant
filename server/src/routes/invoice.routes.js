import { Router } from 'express';
import { PERMISSIONS as P } from '@rms/shared';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import { idParam } from '../validators/common.js';
import { createInvoiceSchema, emailInvoiceSchema, invoicePdfSchema, listInvoicesSchema } from '../validators/payment.validators.js';
import * as c from '../controllers/invoice.controller.js';

const r = Router();
r.use(authenticate);
r.get('/', authorize(P.INVOICES_READ), validate(listInvoicesSchema), c.list);
r.post('/', authorize(P.INVOICES_MANAGE), validate(createInvoiceSchema), c.create);
r.get('/:id', authorize(P.INVOICES_READ), validate({ params: idParam }), c.get);
r.get('/:id/pdf', authorize(P.INVOICES_READ), validate(invoicePdfSchema), c.download);
r.post('/:id/email', authorize(P.INVOICES_MANAGE), validate(emailInvoiceSchema), c.email);
r.post('/:id/share', authorize(P.INVOICES_MANAGE), validate({ params: idParam }), c.share);
r.delete('/:id/share', authorize(P.INVOICES_MANAGE), validate({ params: idParam }), c.unshare);
export default r;
