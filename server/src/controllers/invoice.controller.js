import * as invoices from '../services/invoice.service.js';
import { audit } from '../services/audit.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const send = (res, data, status = 200) => res.status(status).json({ success: true, data });
const pdf = (res, buffer, name, download) => res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${name}.pdf"`, 'Cache-Control': 'no-store' }).send(buffer);

export const list = asyncHandler(async (req, res) => send(res, await invoices.listInvoices(req.user, req.query)));
export const get = asyncHandler(async (req, res) => send(res, await invoices.getInvoice(req.user, req.params.id)));
export const create = asyncHandler(async (req, res) => {
  const inv = await invoices.createStaffInvoice(req.user, req.body.orderIds);
  audit(req, 'invoice.create', { entity: 'Invoice', entityId: inv._id, meta: { invoiceNo: inv.invoiceNo, orders: inv.orders.length }, branch: inv.branch });
  send(res, await invoices.invoiceView(inv), 201);
});
export const download = asyncHandler(async (req, res) => {
  const { buffer, invoice } = await invoices.staffInvoicePdf(req.user, req.params.id, req.query.format || 'a4');
  pdf(res, buffer, invoice.invoiceNo, req.query.download === '1');
});
export const email = asyncHandler(async (req, res) => {
  const r = await invoices.emailInvoice(req.user, req.params.id, req.body.to);
  audit(req, 'invoice.email', { entity: 'Invoice', entityId: req.params.id });
  send(res, r);
});
export const share = asyncHandler(async (req, res) => { const r = await invoices.shareInvoice(req.user, req.params.id); audit(req, 'invoice.share', { entity: 'Invoice', entityId: req.params.id }); send(res, r); });
export const unshare = asyncHandler(async (req, res) => { const r = await invoices.revokeShare(req.user, req.params.id); audit(req, 'invoice.unshare', { entity: 'Invoice', entityId: req.params.id }); send(res, r); });
export const sharedPdf = asyncHandler(async (req, res) => {
  const { buffer, invoice } = await invoices.sharedInvoicePdf(req.params.token);
  pdf(res, buffer, invoice.invoiceNo, false);
});
