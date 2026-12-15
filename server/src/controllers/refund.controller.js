import * as refunds from '../services/refund.service.js';
import { audit } from '../services/audit.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const send = (res, data, status = 200) => res.status(status).json({ success: true, data });

export const create = asyncHandler(async (req, res) => {
  const r = await refunds.requestRefund(req.user, req.body, req.get('idempotency-key'));
  if (!r.replay) audit(req, 'refund.create', { entity: 'Refund', entityId: r.refund._id, meta: { amount: r.refund.amount, payment: String(r.refund.payment), reason: r.refund.reason }, branch: r.refund.branch });
  send(res, { refund: r.refund, creditNoteIds: r.creditNoteIds || r.refund.creditNotes, pending: !!r.pending, replay: r.replay }, r.replay ? 200 : 201);
});
export const list = asyncHandler(async (req, res) => send(res, await refunds.listRefunds(req.user, req.query)));
