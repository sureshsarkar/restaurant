import { Router } from 'express';
import { PERMISSIONS as P } from '@rms/shared';
import { authenticate, authorize } from '../middleware/auth.js';
import { validate } from '../middleware/validate.js';
import * as c from '../controllers/table.controller.js';
import * as v from '../validators/table.validators.js';
import { idParam } from '../validators/common.js';
import * as f from '../controllers/floor.controller.js';
import * as fv from '../validators/floor.validators.js';

const r = Router();
r.use(authenticate);
r.get('/', authorize(P.TABLES_READ), validate(v.listTablesSchema), c.list);
r.post('/', authorize(P.TABLES_MANAGE), validate(v.createTableSchema), c.create);
r.post('/bulk', authorize(P.TABLES_MANAGE), validate(v.bulkTablesSchema), c.bulk);
// Floor operations (the waiter and cashier do these too, so they use tables:operate rather than tables:manage)
r.get('/floor', authorize(P.TABLES_READ), validate(fv.floorSchema), f.floorView);
r.post('/transfer', authorize(P.TABLES_OPERATE), validate(fv.transferSchema), f.transfer);
r.post('/merge', authorize(P.TABLES_OPERATE), validate(fv.mergeSchema), f.merge);
r.get('/:id/detail', authorize(P.TABLES_READ), validate(fv.idOnly), f.tableDetail);
r.post('/:id/close-session', authorize(P.TABLES_OPERATE), validate(fv.closeSessionSchema), f.closeSession);
r.post('/:id/unmerge', authorize(P.TABLES_OPERATE), validate(fv.idOnly), f.unmerge);
r.post('/:id/assign', authorize(P.TABLES_OPERATE), validate(fv.assignSchema), f.assign);
r.post('/:id/cleaning', authorize(P.TABLES_OPERATE), validate(fv.cleaningSchema), f.cleaning);
r.post('/:id/reserve', authorize(P.TABLES_OPERATE), validate(fv.reserveSchema), f.reserve);
r.post('/:id/request-bill', authorize(P.TABLES_OPERATE), validate(fv.idOnly), f.requestBill);
r.get('/qr-cards.pdf', authorize(P.TABLES_MANAGE), validate(v.bulkPdfSchema), c.qrBulkPdf); // before '/:id'
r.patch('/:id', authorize(P.TABLES_MANAGE), validate(v.updateTableSchema), c.update);
r.get('/:id/qr.png', authorize(P.TABLES_MANAGE), validate(v.qrPngSchema), c.qrPng);
r.get('/:id/qr-card.pdf', authorize(P.TABLES_MANAGE), validate(v.qrPdfSchema), c.qrCardPdf);
r.post('/:id/qr/regenerate', authorize(P.TABLES_MANAGE), validate({ params: idParam }), c.regenerate);
r.post('/:id/qr/revoke', authorize(P.TABLES_MANAGE), validate({ params: idParam }), c.revoke);
export default r;
