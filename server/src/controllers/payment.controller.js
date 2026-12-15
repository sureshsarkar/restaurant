import * as payments from '../services/payment.service.js';
import * as gateway from '../services/gateway.service.js';
import * as invoices from '../services/invoice.service.js';
import { Payment } from '../models/index.js';
import { audit } from '../services/audit.service.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { ApiError } from '../utils/ApiError.js';

const send = (res, data, status = 200) => res.status(status).json({ success: true, data });

// ------------------------------------------------------------------ guest
export const bill = asyncHandler(async (req, res) => send(res, { ...(await payments.guestBill(req.tableSession)), gateway: { enabled: gateway.enabled(), testMode: gateway.provider() === 'mock' }, invoices: await invoices.guestInvoices(req.tableSession) }));
export const createIntent = asyncHandler(async (req, res) => send(res, await payments.createIntent({ table: req.table, session: req.tableSession }, req.body, req.get('idempotency-key')), 201));
export const verify = asyncHandler(async (req, res) => {
  const r = await payments.verifyGuestPayment(req.tableSession, req.body);
  send(res, { status: r.payment.status, paymentId: r.payment._id, alreadyProcessed: r.already, excess: r.payment.excess });
});
export const reportFailure = asyncHandler(async (req, res) => {
  const p = await Payment.findOne({ providerOrderId: req.body.gatewayOrderId, tableSession: req.tableSession._id });
  if (!p) throw ApiError.notFound('Payment not found');
  await payments.failPayment(p._id, req.body.reason || 'Payment was not completed', { onlyIfSession: req.tableSession._id });
  send(res, await payments.paymentForGuest(req.tableSession, p._id));
});
export const getPayment = asyncHandler(async (req, res) => send(res, await payments.paymentForGuest(req.tableSession, req.params.id)));

/** Test gateway only: plays the part of Razorpay Checkout so the whole flow can be exercised without real money. */
export const mockComplete = asyncHandler(async (req, res) => {
  if (gateway.provider() !== 'mock') throw ApiError.notFound('Not found');
  const p = await Payment.findOne({ _id: req.body.paymentId, tableSession: req.tableSession._id });
  if (!p || p.provider !== 'mock') throw ApiError.notFound('Payment not found');
  if (req.body.outcome === 'failure') return send(res, { outcome: 'failure', gatewayOrderId: p.providerOrderId, reason: 'Test payment declined' });
  const id = `pay_mock_${p._id.toString().slice(-12)}`;
  gateway._mock.record(p.providerOrderId, { id, status: 'captured', amount: p.amount, method: 'upi' });
  send(res, { outcome: 'success', gatewayOrderId: p.providerOrderId, paymentId: id, signature: gateway.mockSign({ orderId: p.providerOrderId, paymentId: id }) });
});

export const guestInvoicePdf = asyncHandler(async (req, res) => {
  const { buffer, invoice } = await invoices.guestInvoicePdf(req.tableSession, req.params.id, req.query.format || 'a4');
  res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="${invoice.invoiceNo}.pdf"`, 'Cache-Control': 'no-store' }).send(buffer);
});

// ------------------------------------------------------------------ staff
export const record = asyncHandler(async (req, res) => {
  const r = await payments.recordPayment(req.user, req.body, req.get('idempotency-key'));
  if (!r.replay) audit(req, 'payment.record', { entity: 'Payment', entityId: r.payment._id, meta: { amount: r.payment.amount, method: r.payment.method, orders: r.payment.allocations.length }, branch: r.payment.branch });
  send(res, { payment: r.payment, invoiceIds: r.invoiceIds || [], replay: r.replay }, r.replay ? 200 : 201);
});
export const list = asyncHandler(async (req, res) => send(res, await payments.listPayments(req.user, req.query)));
export const reconciliation = asyncHandler(async (req, res) => send(res, await payments.reconciliation(req.user, req.query)));
export const markReconciled = asyncHandler(async (req, res) => {
  const r = await payments.markReconciled(req.user, req.body.ids);
  audit(req, 'payment.reconcile', { entity: 'Payment', meta: { count: r.reconciled } });
  send(res, r);
});
export const recover = asyncHandler(async (_req, res) => send(res, await payments.recoverPendingPayments()));
