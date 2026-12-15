import * as svc from '../services/table.service.js';
import * as qr from '../services/qr.service.js';
import { Restaurant } from '../models/index.js';
import { audit } from '../services/audit.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const send = (res, data, status = 200, meta) => res.status(status).json({ success: true, data, ...(meta && { meta }) });
const file = (res, buf, type, name, download) => {
  res.set({ 'Content-Type': type, 'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${name}"`, 'Cache-Control': 'no-store' });
  res.send(buf);
};
const strip = (t) => { const o = t.toObject ? t.toObject() : t; delete o.qrToken; return o; };

export const list = asyncHandler(async (req, res) => send(res, await svc.listTables(req.user, req.query)));
export const create = asyncHandler(async (req, res) => {
  const t = await svc.createTable(req.user, req.body);
  audit(req, 'table.create', { entity: 'Table', entityId: t._id, branch: t.branch });
  send(res, strip(t), 201);
});
export const bulk = asyncHandler(async (req, res) => {
  const out = await svc.bulkCreate(req.user, req.body);
  audit(req, 'table.bulk_create', { entity: 'Table', meta: out });
  send(res, out, 201);
});
export const update = asyncHandler(async (req, res) => {
  const t = await svc.updateTable(req.user, req.params.id, req.body);
  audit(req, 'table.update', { entity: 'Table', entityId: t._id, branch: t.branch, meta: { fields: Object.keys(req.body) } });
  send(res, strip(t));
});
export const regenerate = asyncHandler(async (req, res) => {
  const t = await svc.regenerateQr(req.user, req.params.id);
  audit(req, 'table.qr_regenerate', { entity: 'Table', entityId: t._id, branch: t.branch });
  send(res, strip(t));
});
export const revoke = asyncHandler(async (req, res) => {
  const t = await svc.revokeQr(req.user, req.params.id);
  audit(req, 'table.qr_revoke', { entity: 'Table', entityId: t._id, branch: t.branch });
  send(res, strip(t));
});

export const qrPng = asyncHandler(async (req, res) => {
  const t = await svc.loadTable(req.user, req.params.id);
  file(res, await qr.qrPng(t.qrToken, req.query.size || 512), 'image/png', `table-${t.number}-qr.png`, req.query.download);
});
export const qrCardPdf = asyncHandler(async (req, res) => {
  const t = await svc.loadTable(req.user, req.params.id);
  const restaurant = await Restaurant.findById(t.restaurant);
  file(res, await qr.singleCardPdf(restaurant, t), 'application/pdf', `table-${t.number}-qr-card.pdf`, req.query.download);
});
export const qrBulkPdf = asyncHandler(async (req, res) => {
  const { branch, tables } = await svc.tablesForCards(req.user, req.query);
  const restaurant = await Restaurant.findById(branch.restaurant);
  file(res, await qr.bulkCardsPdf(restaurant, tables), 'application/pdf', 'table-qr-codes.pdf', req.query.download);
});

export const publicResolve = asyncHandler(async (req, res) => send(res, await svc.resolvePublicToken(req.params.token)));
