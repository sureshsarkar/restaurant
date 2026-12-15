import * as kitchen from '../services/kitchen.service.js';
import { audit } from '../services/audit.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const send = (res, data, status = 200) => res.status(status).json({ success: true, data });

export const board = asyncHandler(async (req, res) => send(res, await kitchen.board(req.user, req.query)));
export const setStatus = asyncHandler(async (req, res) => {
  const r = await kitchen.setTicketStatus(req.user, req.params.id, req.body.status);
  if (r.changed) audit(req, `kitchen.ticket.${req.body.status}`, { entity: 'KitchenTicket', entityId: req.params.id, meta: { orderNo: r.ticket.orderNo, station: r.ticket.station } });
  send(res, r);
});
export const setPriority = asyncHandler(async (req, res) => send(res, await kitchen.setPriority(req.user, req.params.id, req.body.priority)));
export const kot = asyncHandler(async (req, res) => {
  const buf = await kitchen.kotPdf(req.user, req.params.id);
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="kot-${req.params.id}.pdf"`, 'Cache-Control': 'no-store' }).send(buf);
});
