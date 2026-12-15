import * as orders from '../services/order.service.js';
import { audit } from '../services/audit.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const send = (res, data, status = 200, meta) => res.status(status).json({ success: true, data, ...(meta && { meta }) });

export const list = asyncHandler(async (req, res) => { const { items, meta } = await orders.listOrders(req.user, req.query); send(res, items, 200, meta); });
export const get = asyncHandler(async (req, res) => send(res, await orders.getOrder(req.user, req.params.id)));
export const setStatus = asyncHandler(async (req, res) => {
  const o = await orders.updateStatus(req.user, req.params.id, req.body.status, req.body.reason);
  audit(req, `order.${req.body.status}`, { entity: 'Order', entityId: o._id, branch: o.branch, meta: { orderNo: o.orderNo, reason: req.body.reason } });
  send(res, { _id: o._id, orderNo: o.orderNo, status: o.status });
});
