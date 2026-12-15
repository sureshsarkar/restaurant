import * as svc from '../services/coupon.admin.service.js';
import { audit } from '../services/audit.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const send = (res, data, status = 200, meta) => res.status(status).json({ success: true, data, ...(meta && { meta }) });
export const list = asyncHandler(async (req, res) => { const { items, meta } = await svc.listCoupons(req.user, req.query); send(res, items, 200, meta); });
export const create = asyncHandler(async (req, res) => { const c = await svc.createCoupon(req.user, req.body); audit(req, 'coupon.create', { entity: 'Coupon', entityId: c._id, meta: { code: c.code } }); send(res, c, 201); });
export const update = asyncHandler(async (req, res) => { const c = await svc.updateCoupon(req.user, req.params.id, req.body); audit(req, 'coupon.update', { entity: 'Coupon', entityId: c._id }); send(res, c); });
export const remove = asyncHandler(async (req, res) => { const r = await svc.removeCoupon(req.user, req.params.id); audit(req, 'coupon.remove', { entity: 'Coupon', entityId: req.params.id, meta: r }); send(res, r); });
