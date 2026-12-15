import fs from 'node:fs';
import PDFDocument from 'pdfkit';
import { ORDER_STATUS } from '@rms/shared';
import { Counter, Customer, Invoice, Order, OrderItem, Payment, Restaurant, Settings, Table } from '../models/index.js';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';
import { randomToken } from '../utils/crypto.js';
import { canAccessBranch, tenantFilter } from '../utils/scope.js';
import { pageMeta, parsePagination } from '../utils/pagination.js';
import { sendMail } from './mail.service.js';
import { loadStoredImage } from './upload.service.js';
import { resolveBranch } from './scope.service.js';
import { withTxn } from './order.service.js';

const sum = (a) => a.reduce((x, y) => x + y, 0);

// ---------------------------------------------------------------------------------------------
// Numbering and creation
// ---------------------------------------------------------------------------------------------
/** Gap-free invoice numbers: the counter moves inside the same transaction that stores the invoice. */
async function nextInvoiceNo(restaurantId, type, s) {
  if (type === 'credit_note') {
    const c = await Counter.findOneAndUpdate({ _id: `credit-note:${restaurantId}` }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after', session: s });
    return `CN-${String(c.seq).padStart(5, '0')}`;
  }
  // Pipeline update: works even when the counter field does not exist yet (older settings documents).
  const before = await Settings.findOneAndUpdate({ restaurant: restaurantId }, [{ $set: { 'invoice.nextNumber': { $add: [{ $ifNull: ['$invoice.nextNumber', 1] }, 1] } } }], { returnDocument: 'before', session: s, updatePipeline: true });
  const prefix = (before?.invoice?.prefix || 'INV').replace(/[^A-Za-z0-9-]/g, '').slice(0, 10) || 'INV';
  let n = before ? before.invoice?.nextNumber ?? 1 : undefined;
  if (!before) {
    const c = await Counter.findOneAndUpdate({ _id: `invoice:${restaurantId}` }, { $inc: { seq: 1 } }, { upsert: true, returnDocument: 'after', session: s });
    n = c.seq;
  }
  return `${prefix}-${String(n || 1).padStart(5, '0')}`;
}

const addressLine = (a = {}) => [a.line1, a.line2, a.city, a.state, a.pincode].filter(Boolean).join(', ');

async function sellerSnapshot(restaurantId, settings) {
  const r = await Restaurant.findById(restaurantId).lean();
  return { name: r.name, address: addressLine(r.address), gstin: r.gstin, fssai: r.fssai, phone: r.phone, email: r.email, logoUrl: r.logo?.url, footer: settings?.invoice?.footer };
}

function mergeTaxes(orders) {
  const m = new Map();
  for (const t of orders.flatMap((o) => o.totals.taxes || [])) {
    const k = `${t.name}|${t.rateBp}`;
    m.set(k, { name: t.name, rateBp: t.rateBp, amount: (m.get(k)?.amount || 0) + t.amount });
  }
  return [...m.values()];
}

/**
 * Creates one invoice for the given orders (several orders of a table can be billed together).
 * Orders that already belong to an invoice are left alone: an order is billed exactly once.
 */
export async function createInvoice(orderIds, { by } = {}) {
  let invoice;
  await withTxn(async (s) => {
    const orders = await Order.find({ _id: { $in: orderIds } }).sort({ createdAt: 1 }).session(s);
    if (!orders.length || orders.length !== new Set(orderIds.map(String)).size) throw ApiError.notFound('Order not found');
    if (new Set(orders.map((o) => String(o.branch))).size !== 1) throw ApiError.badRequest('Choose orders from a single branch');
    if (orders.some((o) => o.status === ORDER_STATUS.CANCELLED)) throw ApiError.conflict('A cancelled order cannot be billed');
    if (orders.some((o) => o.invoice)) throw ApiError.conflict('One of these orders already has an invoice');
    const first = orders[0];
    const [items, settings, table, customer] = await Promise.all([
      OrderItem.find({ order: { $in: orders.map((o) => o._id) }, status: { $ne: 'cancelled' } }).sort({ createdAt: 1, _id: 1 }).session(s).lean(),
      Settings.findOne({ restaurant: first.restaurant }).session(s).lean(),
      Table.findById(first.table).select('number').session(s).lean(),
      first.customer ? Customer.findById(first.customer).select('email name').session(s).lean() : null,
    ]);
    const orderOf = new Map(orders.map((o) => [String(o._id), o]));
    const t = (k) => sum(orders.map((o) => o.totals[k] || 0));
    const doc = {
      restaurant: first.restaurant, branch: first.branch, type: 'invoice',
      invoiceNo: await nextInvoiceNo(first.restaurant, 'invoice', s),
      orders: orders.map((o) => o._id), orderNos: orders.map((o) => o.orderNo), tableSession: first.tableSession, tableNumber: table?.number,
      customerName: orders.find((o) => o.customerName)?.customerName || customer?.name, customerPhone: orders.find((o) => o.customerPhone)?.customerPhone, customerEmail: customer?.email,
      lines: items.map((i) => ({
        name: i.name, detail: [i.size?.name, ...(i.addOns || []).map((a) => `+ ${a.name}`)].filter(Boolean).join(', ') || undefined,
        quantity: i.quantity, unitPrice: i.unitPrice, lineTotal: i.lineTotal,
        ...(orders.length > 1 && { detail: [`#${orderOf.get(String(i.order))?.orderNo}`, i.size?.name, ...(i.addOns || []).map((a) => `+ ${a.name}`)].filter(Boolean).join(', ') }),
      })),
      subtotal: t('subtotal'), discount: t('discount'), taxes: mergeTaxes(orders), taxTotal: t('taxTotal'), taxIncluded: t('taxIncluded'), tip: t('tip'), grandTotal: t('grandTotal'),
      couponCode: orders.map((o) => o.coupon?.code).filter(Boolean)[0], currency: settings?.currency || 'INR',
      seller: await sellerSnapshot(first.restaurant, settings), createdBy: by,
    };
    [invoice] = await Invoice.create([doc], { session: s });
    // Claim the orders; if staff and the payment webhook race, exactly one of them wins and the other rolls back.
    const claimed = await Order.updateMany({ _id: { $in: orders.map((o) => o._id) }, invoice: null }, { invoice: invoice._id }, { session: s });
    if (claimed.modifiedCount !== orders.length) throw ApiError.conflict('One of these orders already has an invoice');
  });
  return invoice;
}

/** After payment: bills every order that just became fully paid and has no invoice yet (one invoice for orders paid together). */
export async function autoInvoiceOrders(orderIds) {
  const orders = await Order.find({ _id: { $in: orderIds }, invoice: null, status: { $ne: ORDER_STATUS.CANCELLED } }).select('_id').lean();
  if (!orders.length) return [];
  try {
    const inv = await createInvoice(orders.map((o) => o._id));
    return [inv._id];
  } catch (err) {
    if (err.status === 409) return []; // someone billed them first
    throw err;
  }
}

// ---------------------------------------------------------------------------------------------
// Credit notes (refunds)
// ---------------------------------------------------------------------------------------------
/** A credit note reverses `amount` of an invoice, scaling every component (items, discount, tax, tip) proportionally. */
export async function createCreditNote(invoiceId, amount, { reason, refundId, by } = {}, s) {
  const orig = await Invoice.findById(invoiceId).session(s || null);
  if (!orig || orig.type !== 'invoice') return null;
  const ratio = Math.min(1, amount / (orig.grandTotal || amount));
  const scale = (n) => Math.round((n || 0) * ratio);
  const taxes = orig.taxes.map((t) => ({ name: t.name, rateBp: t.rateBp, amount: scale(t.amount) }));
  const taxTotal = sum(taxes.map((t) => t.amount));
  const taxIncluded = scale(orig.taxIncluded);
  const discount = scale(orig.discount);
  const tip = scale(orig.tip);
  const subtotal = amount - (taxTotal - taxIncluded) - tip + discount; // absorbs rounding so the parts always add up to `amount`
  const create = async (session) => {
    const doc = {
      restaurant: orig.restaurant, branch: orig.branch, type: 'credit_note', invoiceNo: await nextInvoiceNo(orig.restaurant, 'credit_note', session),
      orders: orig.orders, orderNos: orig.orderNos, tableSession: orig.tableSession, tableNumber: orig.tableNumber,
      customerName: orig.customerName, customerPhone: orig.customerPhone, customerEmail: orig.customerEmail,
      lines: [{ name: `Refund against invoice ${orig.invoiceNo}`, detail: reason, quantity: 1, unitPrice: subtotal, lineTotal: subtotal }],
      subtotal, discount, taxes, taxTotal, taxIncluded, tip, grandTotal: amount, currency: orig.currency, seller: orig.seller, originalInvoice: orig._id, refund: refundId, reason, createdBy: by,
    };
    const [cn] = await Invoice.create([doc], { session });
    return cn;
  };
  return s ? create(s) : withTxn(create);
}

// ---------------------------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------------------------
const METHOD_LABEL = { cash: 'Cash', upi: 'UPI', gpay: 'Google Pay', phonepe: 'PhonePe', paytm: 'Paytm', debit_card: 'Debit card', credit_card: 'Credit card', netbanking: 'Net banking', other: 'Other', razorpay: 'Online' };
const GATEWAY_LABEL = { upi: 'UPI', card: 'Card', netbanking: 'Net banking', wallet: 'Wallet', emi: 'EMI' };
export function paymentLabel(p) {
  if (p.provider === 'manual') return METHOD_LABEL[p.method] || p.method;
  const via = GATEWAY_LABEL[p.gatewayMethod] || p.gatewayMethod;
  return `${p.provider === 'mock' ? 'Online (test)' : 'Online'}${via ? ` - ${via}` : ''}`;
}

/** Payment facts for an invoice are read live, so they stay correct after later payments and refunds. */
async function paymentInfo(invoice) {
  const orders = await Order.find({ _id: { $in: invoice.orders } }).select('totals paymentStatus').lean();
  const paid = sum(orders.map((o) => o.totals.paid || 0));
  const refunded = sum(orders.map((o) => o.totals.refunded || 0));
  const due = Math.max(0, invoice.grandTotal - paid);
  let status = 'unpaid';
  if (paid >= invoice.grandTotal && invoice.grandTotal > 0) status = refunded >= paid ? 'refunded' : refunded > 0 ? 'partially_refunded' : 'paid';
  else if (paid > 0) status = 'partial';
  const payments = await Payment.find({ 'allocations.order': { $in: invoice.orders }, status: { $in: ['captured', 'refunded', 'partially_refunded'] } }).sort({ capturedAt: 1 }).lean();
  return {
    status, paid, refunded, due,
    payments: payments.map((p) => ({ _id: p._id, method: paymentLabel(p), amount: p.allocations.filter((a) => invoice.orders.some((o) => String(o) === String(a.order))).reduce((x, a) => x + a.applied, 0), reference: p.providerPaymentId || p.reference, at: p.capturedAt })),
  };
}

export async function invoiceView(invoice) {
  const o = invoice.toObject ? invoice.toObject() : invoice;
  return { ...o, payment: o.type === 'invoice' ? await paymentInfo(o) : undefined, shareToken: undefined, shared: !!o.shareToken };
}

async function loadInvoice(user, id) {
  const inv = await Invoice.findOne({ _id: id, ...tenantFilter(user) });
  if (!inv || !canAccessBranch(user, inv.branch)) throw ApiError.notFound('Invoice not found');
  return inv;
}
export const getInvoice = async (user, id) => invoiceView(await loadInvoice(user, id));

export async function listInvoices(user, q) {
  const branch = await resolveBranch(user, q.branch);
  const { page, limit, skip } = parsePagination(q, { defaultLimit: 30 });
  const filter = { branch: branch._id };
  if (q.type) filter.type = q.type;
  if (q.q) filter.$or = [{ invoiceNo: new RegExp(`^${q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'i') }, { customerName: new RegExp(q.q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') }];
  if (q.from || q.to) filter.createdAt = { ...(q.from && { $gte: new Date(q.from) }), ...(q.to && { $lte: new Date(q.to) }) };
  const [items, total] = await Promise.all([Invoice.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit).select('-lines -shareToken').lean(), Invoice.countDocuments(filter)]);
  return { items, meta: pageMeta(total, page, limit) };
}

/** Staff bill orders together (for example the whole table) before or after payment. */
export async function createStaffInvoice(user, orderIds) {
  const orders = await Order.find({ _id: { $in: orderIds }, ...tenantFilter(user) }).select('branch').lean();
  if (orders.length !== new Set(orderIds.map(String)).size) throw ApiError.notFound('Order not found');
  if (orders.some((o) => !canAccessBranch(user, o.branch))) throw ApiError.forbidden('You do not have access to this branch');
  return createInvoice(orderIds, { by: user._id });
}

// ---------------------------------------------------------------------------------------------
// Sharing and email
// ---------------------------------------------------------------------------------------------
const apiBase = () => (env.API_PUBLIC_URL || `http://localhost:${env.PORT}`).replace(/\/$/, '');

export async function shareInvoice(user, id) {
  const inv = await loadInvoice(user, id);
  if (!inv.shareToken) { inv.shareToken = randomToken(24); await inv.save(); }
  const url = `${apiBase()}/api/public/shared-invoices/${inv.shareToken}/pdf`;
  const phone = String(inv.customerPhone || '').replace(/\D/g, '');
  const text = `Your bill from ${inv.seller?.name} (${inv.invoiceNo}): ${url}`;
  return { url, whatsappUrl: `https://wa.me/${phone.length === 10 ? `91${phone}` : phone}?text=${encodeURIComponent(text)}`, hasPhone: phone.length >= 10 };
}
export async function revokeShare(user, id) {
  const inv = await loadInvoice(user, id);
  await Invoice.updateOne({ _id: inv._id }, { $unset: { shareToken: 1 } });
  return { revoked: true };
}
export async function sharedInvoicePdf(token) {
  if (!/^[\w-]{20,64}$/.test(token)) throw ApiError.notFound('Invoice not found');
  const inv = await Invoice.findOne({ shareToken: token });
  if (!inv) throw ApiError.notFound('Invoice not found');
  return { buffer: await invoicePdf(inv, 'a4'), invoice: inv };
}

export async function emailInvoice(user, id, to) {
  const inv = await loadInvoice(user, id);
  const address = to || inv.customerEmail;
  if (!address) throw ApiError.badRequest('Enter an email address to send the invoice to');
  const buffer = await invoicePdf(inv, 'a4');
  const kind = inv.type === 'credit_note' ? 'credit note' : 'invoice';
  await sendMail({
    to: address, subject: `Your ${kind} ${inv.invoiceNo} from ${inv.seller?.name}`,
    text: `Hello${inv.customerName ? ` ${inv.customerName}` : ''},\n\nPlease find your ${kind} ${inv.invoiceNo} for ${money(inv.grandTotal, true)} attached.\n\nThank you for dining with us.\n${inv.seller?.name}`,
    attachments: [{ filename: `${inv.invoiceNo}.pdf`, content: buffer, contentType: 'application/pdf' }],
  });
  await Invoice.updateOne({ _id: inv._id }, { $addToSet: { emailedTo: address }, emailedAt: new Date() });
  return { sent: true, to: address };
}

// ---------------------------------------------------------------------------------------------
// PDF (A4 invoice, 80 mm and 58 mm thermal receipts)
// ---------------------------------------------------------------------------------------------
const FONT = env.INVOICE_FONT_PATH && fs.existsSync(env.INVOICE_FONT_PATH) ? env.INVOICE_FONT_PATH : null;
const fmt = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** The built-in PDF fonts have no rupee sign, so unless a font file is configured amounts are printed as "Rs.". */
export const money = (paise, withSymbol = false) => `${FONT ? '₹' : 'Rs.'}${withSymbol ? ' ' : ''}${fmt.format((paise || 0) / 100)}`;
const bpText = (bp) => `${(bp / 100).toFixed(bp % 100 ? 2 : 0).replace(/\.?0+$/, '')}%`;
const dateText = (d, tz = 'Asia/Kolkata') => new Intl.DateTimeFormat('en-IN', { timeZone: tz, day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true }).format(new Date(d));
const MM = 72 / 25.4;
export const RECEIPT_FORMATS = { a4: null, '80mm': 80 * MM, '58mm': 58 * MM };

function toBuffer(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.end();
  });
}
const useFont = (doc) => { if (FONT) { doc.registerFont('Body', FONT); doc.registerFont('BodyBold', FONT); } };
const reg = (doc) => doc.font(FONT ? 'Body' : 'Helvetica');
const bold = (doc) => doc.font(FONT ? 'BodyBold' : 'Helvetica-Bold');

function drawA4(doc, inv, info, logo) {
  const L = 48; const R = doc.page.width - 48; const W = R - L;
  const ORANGE = '#f97316'; const GREY = '#6b7280';
  let y = 48;
  if (logo) { try { doc.image(logo, L, y, { fit: [56, 56] }); } catch { /* unsupported image */ } }
  const tx = logo ? L + 68 : L;
  reg(doc); bold(doc).fontSize(18).fillColor('#111').text(inv.seller?.name || '', tx, y, { width: W * 0.55 });
  reg(doc).fontSize(9).fillColor(GREY);
  const lines = [inv.seller?.address, [inv.seller?.phone, inv.seller?.email].filter(Boolean).join('  |  '), inv.seller?.gstin && `GSTIN: ${inv.seller.gstin}`, inv.seller?.fssai && `FSSAI Lic. No: ${inv.seller.fssai}`].filter(Boolean);
  for (const l of lines) doc.text(l, tx, doc.y + 1, { width: W * 0.55 });
  const title = inv.type === 'credit_note' ? 'CREDIT NOTE' : inv.seller?.gstin ? 'TAX INVOICE' : 'INVOICE';
  bold(doc).fontSize(20).fillColor(ORANGE).text(title, L, y, { width: W, align: 'right' });
  reg(doc).fontSize(9).fillColor('#111');
  const meta = [[inv.type === 'credit_note' ? 'Credit note no.' : 'Invoice no.', inv.invoiceNo], ['Date', dateText(inv.createdAt)], [inv.orderNos?.length > 1 ? 'Orders' : 'Order', inv.orderNos?.map((n) => `#${n}`).join(', ')]];
  if (inv.tableNumber) meta.push(['Table', String(inv.tableNumber)]);
  if (inv.originalInvoice) meta.push(['Against invoice', inv.originalInvoiceNo || '']);
  let my = y + 28;
  for (const [k, v] of meta) { doc.fillColor(GREY).text(k, L + W * 0.6, my, { width: W * 0.15 }); doc.fillColor('#111').text(String(v ?? ''), L + W * 0.75, my, { width: W * 0.25, align: 'right' }); my += 13; }
  y = Math.max(doc.y, my) + 18;
  if (inv.customerName || inv.customerPhone) {
    doc.fillColor(GREY).fontSize(8).text('BILLED TO', L, y); doc.fillColor('#111').fontSize(10).text([inv.customerName, inv.customerPhone].filter(Boolean).join('  |  '), L, y + 11);
    y += 36;
  }
  // items table
  const cols = { item: L, qty: L + W * 0.56, rate: L + W * 0.68, amt: L + W * 0.84 };
  doc.rect(L, y, W, 22).fill('#fff7ed');
  bold(doc).fontSize(9).fillColor('#9a3412');
  doc.text('Item', cols.item + 8, y + 7); doc.text('Qty', cols.qty, y + 7, { width: W * 0.1, align: 'right' }); doc.text('Rate', cols.rate, y + 7, { width: W * 0.14, align: 'right' }); doc.text('Amount', cols.amt, y + 7, { width: W * 0.16 - 8, align: 'right' });
  y += 28; reg(doc).fillColor('#111');
  for (const l of inv.lines) {
    if (y > doc.page.height - 200) { doc.addPage(); y = 48; }
    reg(doc).fontSize(10).text(l.name, cols.item + 8, y, { width: W * 0.52 });
    const ny = doc.y;
    if (l.detail) { doc.fontSize(8).fillColor(GREY).text(l.detail, cols.item + 8, ny, { width: W * 0.52 }); doc.fillColor('#111'); }
    const bottom = doc.y;
    doc.fontSize(10).text(String(l.quantity), cols.qty, y, { width: W * 0.1, align: 'right' }).text(money(l.unitPrice), cols.rate, y, { width: W * 0.14, align: 'right' }).text(money(l.lineTotal), cols.amt, y, { width: W * 0.16 - 8, align: 'right' });
    y = bottom + 6;
    doc.moveTo(L, y - 2).lineTo(R, y - 2).lineWidth(0.4).strokeColor('#e5e7eb').stroke();
  }
  y += 8;
  // totals
  const row = (label, value, strong) => {
    if (y > doc.page.height - 120) { doc.addPage(); y = 48; }
    (strong ? bold : reg)(doc).fontSize(strong ? 12 : 10).fillColor('#111');
    doc.text(label, L + W * 0.5, y, { width: W * 0.28 }); doc.text(value, L + W * 0.78, y, { width: W * 0.22 - 8, align: 'right' });
    y += strong ? 20 : 15;
  };
  row('Subtotal', money(inv.subtotal));
  if (inv.discount) row(`Discount${inv.couponCode ? ` (${inv.couponCode})` : ''}`, `- ${money(inv.discount)}`);
  for (const t of inv.taxes) row(`${t.name} @ ${bpText(t.rateBp)}`, money(t.amount));
  if (inv.tip) row('Tip', money(inv.tip));
  doc.moveTo(L + W * 0.5, y).lineTo(R, y).lineWidth(0.8).strokeColor('#111').stroke(); y += 6;
  row(inv.type === 'credit_note' ? 'Total refunded' : 'Grand total', money(inv.grandTotal), true);
  if (inv.taxIncluded) { reg(doc).fontSize(8).fillColor(GREY).text(`Prices include ${money(inv.taxIncluded)} of tax`, L + W * 0.5, y, { width: W * 0.5, align: 'right' }); y += 14; }
  y += 10;
  // payment
  if (info) {
    bold(doc).fontSize(9).fillColor(GREY).text('PAYMENT', L, y); y += 13;
    reg(doc).fontSize(10).fillColor('#111').text(`Status: ${info.status.replace('_', ' ').toUpperCase()}`, L, y); y += 14;
    for (const p of info.payments) { doc.text(`${p.method}: ${money(p.amount)}${p.reference ? `   Ref: ${p.reference}` : ''}`, L, y, { width: W }); y = doc.y + 2; }
    if (info.due > 0) { bold(doc).text(`Balance due: ${money(info.due)}`, L, y + 2); y += 18; }
  }
  if (inv.reason && inv.type === 'credit_note') { reg(doc).fontSize(9).fillColor(GREY).text(`Reason: ${inv.reason}`, L, y + 4, { width: W }); }
  reg(doc).fontSize(9).fillColor(GREY).text(inv.seller?.footer || 'Thank you for dining with us!', L, doc.page.height - 70, { width: W, align: 'center' });
  doc.text('This is a computer generated invoice.', L, doc.page.height - 56, { width: W, align: 'center' });
}

/** Thermal receipt. Returns the y position reached so the page can be cut to the exact height. */
function drawReceipt(doc, inv, info, logo, narrow) {
  const pad = narrow ? 6 : 8; const L = pad; const W = doc.page.width - pad * 2; const R = L + W;
  const fs0 = narrow ? 7.5 : 8.5;
  let y = 10;
  const center = (t, size = fs0, b = false) => { (b ? bold : reg)(doc).fontSize(size).fillColor('#000').text(t, L, y, { width: W, align: 'center' }); y = doc.y + 1; };
  const rule = () => { doc.moveTo(L, y + 1).lineTo(R, y + 1).dash(1.5, { space: 1.5 }).lineWidth(0.5).strokeColor('#000').stroke().undash(); y += 5; };
  const pair = (a, b, b2) => { (b2 ? bold : reg)(doc).fontSize(fs0).fillColor('#000'); doc.text(a, L, y, { width: W * 0.58, lineBreak: true }); const ya = doc.y; doc.text(b, L + W * 0.58, y, { width: W * 0.42, align: 'right' }); y = Math.max(ya, doc.y) + 1; };
  if (logo) { try { doc.image(logo, L + W / 2 - 18, y, { fit: [36, 36] }); y += 40; } catch { /* skip */ } }
  center(inv.seller?.name || '', narrow ? 10 : 12, true);
  if (inv.seller?.address) center(inv.seller.address, fs0 - 1);
  if (inv.seller?.phone) center(`Tel: ${inv.seller.phone}`, fs0 - 1);
  if (inv.seller?.gstin) center(`GSTIN: ${inv.seller.gstin}`, fs0 - 1);
  if (inv.seller?.fssai) center(`FSSAI: ${inv.seller.fssai}`, fs0 - 1);
  rule();
  center(inv.type === 'credit_note' ? 'CREDIT NOTE' : inv.seller?.gstin ? 'TAX INVOICE' : 'INVOICE', fs0 + 1, true);
  pair(inv.type === 'credit_note' ? 'Credit note' : 'Invoice', inv.invoiceNo);
  pair('Date', dateText(inv.createdAt));
  pair(inv.orderNos?.length > 1 ? 'Orders' : 'Order', inv.orderNos?.map((n) => `#${n}`).join(', '));
  if (inv.tableNumber) pair('Table', String(inv.tableNumber));
  if (inv.customerName) pair('Customer', inv.customerName);
  rule();
  bold(doc).fontSize(fs0); doc.text('Item', L, y, { width: W * 0.5 }); doc.text('Qty', L + W * 0.5, y, { width: W * 0.14, align: 'right' }); doc.text('Amount', L + W * 0.64, y, { width: W * 0.36, align: 'right' }); y = doc.y + 2;
  for (const l of inv.lines) {
    reg(doc).fontSize(fs0).text(l.name, L, y, { width: W * 0.5 }); const ya = doc.y;
    doc.text(String(l.quantity), L + W * 0.5, y, { width: W * 0.14, align: 'right' }).text(money(l.lineTotal), L + W * 0.64, y, { width: W * 0.36, align: 'right' });
    y = Math.max(ya, doc.y);
    if (l.detail) { doc.fontSize(fs0 - 1.5).fillColor('#444').text(`${l.quantity} x ${money(l.unitPrice)}  ${l.detail}`, L + 4, y, { width: W - 4 }); y = doc.y; doc.fillColor('#000'); }
    y += 2;
  }
  rule();
  pair('Subtotal', money(inv.subtotal));
  if (inv.discount) pair(`Discount${inv.couponCode ? ` (${inv.couponCode})` : ''}`, `- ${money(inv.discount)}`);
  for (const t of inv.taxes) pair(`${t.name} ${bpText(t.rateBp)}`, money(t.amount));
  if (inv.tip) pair('Tip', money(inv.tip));
  rule();
  pair(inv.type === 'credit_note' ? 'REFUNDED' : 'TOTAL', money(inv.grandTotal), true);
  if (info) {
    rule();
    pair('Payment', info.status.replace('_', ' ').toUpperCase());
    for (const p of info.payments) pair(p.method, money(p.amount));
    for (const p of info.payments) if (p.reference) { reg(doc).fontSize(fs0 - 1.5).text(`Ref: ${p.reference}`, L, y, { width: W }); y = doc.y; }
    if (info.due > 0) pair('Balance due', money(info.due), true);
  }
  rule();
  center(inv.seller?.footer || 'Thank you! Visit again.', fs0 - 0.5);
  return y + 14;
}

/** format: 'a4' | '80mm' | '58mm'. Thermal receipts are cut to the exact length of the bill. */
export async function invoicePdf(invoice, format = 'a4') {
  if (!(format in RECEIPT_FORMATS)) throw ApiError.badRequest('Unknown format');
  const inv = invoice.toObject ? invoice.toObject() : invoice;
  if (inv.originalInvoice) inv.originalInvoiceNo = (await Invoice.findById(inv.originalInvoice).select('invoiceNo').lean())?.invoiceNo;
  const [info, logo] = await Promise.all([inv.type === 'invoice' ? paymentInfo(inv) : null, inv.seller?.logoUrl ? loadStoredImage(inv.seller.logoUrl).catch(() => null) : null]);
  const meta = { Title: `${inv.type === 'credit_note' ? 'Credit note' : 'Invoice'} ${inv.invoiceNo}`, Author: inv.seller?.name || 'Restaurant' };

  if (format === 'a4') {
    const doc = new PDFDocument({ size: 'A4', margin: 0, info: meta });
    useFont(doc);
    drawA4(doc, inv, info, logo);
    return toBuffer(doc);
  }
  const width = RECEIPT_FORMATS[format];
  const measure = new PDFDocument({ size: [width, 5000], margin: 0 });
  useFont(measure);
  measure.on('data', () => {});
  const height = Math.ceil(drawReceipt(measure, inv, info, logo, format === '58mm'));
  measure.end();
  const doc = new PDFDocument({ size: [width, Math.max(height, 120)], margin: 0, info: meta });
  useFont(doc);
  drawReceipt(doc, inv, info, logo, format === '58mm');
  return toBuffer(doc);
}

export async function staffInvoicePdf(user, id, format) {
  const inv = await loadInvoice(user, id);
  return { buffer: await invoicePdf(inv, format), invoice: inv };
}
export async function guestInvoicePdf(session, id, format) {
  const orders = await Order.find({ tableSession: session._id, invoice: { $ne: null } }).select('invoice').lean();
  const inv = await Invoice.findOne({ _id: id, $or: [{ _id: { $in: orders.map((o) => o.invoice) } }, { originalInvoice: { $in: orders.map((o) => o.invoice) } }] });
  if (!inv) throw ApiError.notFound('Invoice not found');
  return { buffer: await invoicePdf(inv, format), invoice: inv };
}
export async function guestInvoices(session) {
  const orders = await Order.find({ tableSession: session._id, invoice: { $ne: null } }).select('invoice').lean();
  const ids = [...new Set(orders.map((o) => String(o.invoice)))];
  const list = await Invoice.find({ $or: [{ _id: { $in: ids } }, { originalInvoice: { $in: ids } }] }).sort({ createdAt: 1 }).select('invoiceNo type grandTotal createdAt orderNos').lean();
  return list;
}
