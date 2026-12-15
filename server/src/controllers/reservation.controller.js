import * as svc from '../services/reservation.service.js';
import { audit } from '../services/audit.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const send = (res, data, status = 200) => res.status(status).json({ success: true, data });
const aud = (req, action, id, meta) => audit(req, action, { entity: 'Reservation', entityId: id, meta });

export const list = asyncHandler(async (req, res) => send(res, await svc.listReservations(req.user, req.query)));
export const availability = asyncHandler(async (req, res) => send(res, await svc.availability(req.user, req.query)));
export const create = asyncHandler(async (req, res) => { const r = await svc.createReservation(req.user, req.body); aud(req, 'reservation.create', r._id, { guests: r.guests }); send(res, r, 201); });
export const update = asyncHandler(async (req, res) => { const r = await svc.updateReservation(req.user, req.params.id, req.body); aud(req, 'reservation.update', r._id); send(res, r); });
export const cancel = asyncHandler(async (req, res) => { const r = await svc.cancelReservation(req.user, req.params.id, req.body.reason); aud(req, 'reservation.cancel', r._id, { reason: req.body.reason }); send(res, r); });
export const noShow = asyncHandler(async (req, res) => { const r = await svc.markNoShow(req.user, req.params.id); aud(req, 'reservation.no_show', r._id); send(res, r); });
export const seat = asyncHandler(async (req, res) => { const r = await svc.seat(req.user, req.params.id, req.body); aud(req, 'reservation.seat', req.params.id, { table: r.table }); send(res, r); });
export const walkIn = asyncHandler(async (req, res) => { const r = await svc.walkIn(req.user, req.body); aud(req, 'reservation.walk_in', r.reservation._id, { table: r.table }); send(res, r, 201); });
export const waitlist = asyncHandler(async (req, res) => send(res, await svc.listWaitlist(req.user, req.query)));
export const waitlistAdd = asyncHandler(async (req, res) => send(res, await svc.addToWaitlist(req.user, req.body), 201));
export const waitlistRemove = asyncHandler(async (req, res) => send(res, await svc.removeFromWaitlist(req.user, req.params.id, req.body?.reason)));
