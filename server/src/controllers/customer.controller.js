import * as svc from '../services/customer.service.js';
import * as loyalty from '../services/loyalty.service.js';
import { audit } from '../services/audit.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const send = (res, data, status = 200) => res.status(status).json({ success: true, data });
const aud = (req, action, entity, entityId, meta) => audit(req, action, { entity, entityId, meta });

export const list = asyncHandler(async (req, res) => { const r = await svc.listCustomers(req.user, req.query); res.json({ success: true, data: r.items, meta: r.meta }); });
export const lookup = asyncHandler(async (req, res) => send(res, await svc.lookup(req.user, req.query.phone)));
export const detail = asyncHandler(async (req, res) => send(res, await svc.customerDetail(req.user, req.params.id)));
export const update = asyncHandler(async (req, res) => { const r = await svc.updateCustomer(req.user, req.params.id, req.body); aud(req, 'customer.update', 'Customer', req.params.id, { fields: Object.keys(req.body) }); send(res, r); });
export const forget = asyncHandler(async (req, res) => { const r = await svc.forgetCustomer(req.user, req.params.id); aud(req, 'customer.forget', 'Customer', req.params.id); send(res, r); });
export const adjust = asyncHandler(async (req, res) => { const r = await loyalty.adjustPoints(req.user, req.params.id, req.body); aud(req, 'customer.points.adjust', 'Customer', req.params.id, req.body); send(res, r); });
export const analytics = asyncHandler(async (req, res) => send(res, await svc.analytics(req.user, req.query)));
export const reviews = asyncHandler(async (req, res) => { const r = await svc.listReviews(req.user, req.query); res.json({ success: true, data: r.items, meta: r.meta, summary: r.summary }); });
export const reviewVisible = asyncHandler(async (req, res) => { const r = await svc.setReviewVisible(req.user, req.params.id, req.body.isVisible); aud(req, 'review.visibility', 'Review', req.params.id, req.body); send(res, r); });
export const publicReview = asyncHandler(async (req, res) => send(res, await svc.submitReview({ session: req.tableSession, table: req.table }, req.body), 201));
