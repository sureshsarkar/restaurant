import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { ApiError } from '../utils/ApiError.js';

/**
 * Payment gateway adapter.
 *  - razorpay: the real Razorpay REST API (orders, payment lookup, refunds) and its HMAC signature rules.
 *  - mock:     a local stand-in for development and tests only. It uses the SAME signature scheme and the same code
 *              paths downstream, but no money moves and nothing leaves this machine. Refused in production.
 *  - none:     online payment is switched off.
 * Everything reads `env` at call time so tests can switch provider.
 */
export function provider() {
  const g = env.PAYMENT_GATEWAY;
  if (g === 'razorpay' || g === 'mock' || g === 'none') return g;
  if (env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET) return 'razorpay';
  return env.isProd ? 'none' : 'mock';
}
export const enabled = () => provider() !== 'none';

const mockKey = () => crypto.createHash('sha256').update(`mock-gateway-key:${env.JWT_ACCESS_SECRET}`).digest('hex');
const mockWebhookKey = () => crypto.createHash('sha256').update(`mock-gateway-webhook:${env.JWT_ACCESS_SECRET}`).digest('hex');

/** Public key id the browser needs to open Razorpay Checkout (it is not a secret). */
export const keyId = () => (provider() === 'razorpay' ? env.RAZORPAY_KEY_ID : provider() === 'mock' ? 'rzp_test_mock' : null);
export const webhookSecret = () => (provider() === 'razorpay' ? env.RAZORPAY_WEBHOOK_SECRET : provider() === 'mock' ? mockWebhookKey() : null);
const keySecret = () => (provider() === 'razorpay' ? env.RAZORPAY_KEY_SECRET : mockKey());

const hmac = (secret, data) => crypto.createHmac('sha256', secret).update(data).digest('hex');
function safeEqual(a, b) {
  const x = Buffer.from(String(a ?? ''), 'utf8');
  const y = Buffer.from(String(b ?? ''), 'utf8');
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

/** Razorpay rule: signature = HMAC_SHA256(order_id + "|" + payment_id, key_secret). */
export function verifyPaymentSignature({ orderId, paymentId, signature }) {
  if (!enabled() || !orderId || !paymentId || !signature) return false;
  return safeEqual(hmac(keySecret(), `${orderId}|${paymentId}`), signature);
}
/** Razorpay rule: X-Razorpay-Signature = HMAC_SHA256(raw request body, webhook secret). Fails closed without a secret. */
export function verifyWebhookSignature(rawBody, signature) {
  const secret = webhookSecret();
  if (!secret || !signature || !rawBody) return false;
  return safeEqual(hmac(secret, rawBody), signature);
}
/** Mock only: what Razorpay Checkout would hand the browser after a successful payment. */
export function mockSign({ orderId, paymentId }) {
  if (provider() !== 'mock') throw ApiError.notFound('Not found');
  return hmac(mockKey(), `${orderId}|${paymentId}`);
}
export function mockSignWebhook(rawBody) {
  if (provider() !== 'mock') throw ApiError.notFound('Not found');
  return hmac(mockWebhookKey(), rawBody);
}

// ---------------------------------------------------------------------------------------------
// Razorpay REST (overridable fetch for tests)
// ---------------------------------------------------------------------------------------------
let http = (...args) => fetch(...args);
export const _setHttpForTests = (fn) => { http = fn || ((...a) => fetch(...a)); };

async function rzp(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await http(`https://api.razorpay.com/v1${path}`, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Basic ${Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString('base64')}` },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    throw new ApiError(502, 'The payment gateway could not be reached. Please try again.', 'GATEWAY_UNREACHABLE');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(502, data?.error?.description || 'The payment gateway rejected the request', 'GATEWAY_ERROR');
  return data;
}

const mockPayments = new Map(); // gateway order id -> [{ id, status, amount, method }]  (dev only, per process)
export const _mock = {
  record(orderId, p) { mockPayments.set(orderId, [...(mockPayments.get(orderId) || []), p]); },
  reset() { mockPayments.clear(); },
};

export async function createOrder({ amount, receipt, notes }) {
  const p = provider();
  if (p === 'none') throw ApiError.conflict('Online payment is not available');
  if (p === 'mock') return { id: `order_mock_${crypto.randomBytes(9).toString('base64url')}`, amount, currency: 'INR', receipt };
  const o = await rzp('/orders', { method: 'POST', body: { amount, currency: 'INR', receipt: String(receipt).slice(0, 40), notes } });
  return { id: o.id, amount: o.amount, currency: o.currency, receipt: o.receipt };
}

/** Payments the gateway knows for an order - used to recover payments whose webhook or browser callback never arrived. */
export async function orderPayments(gatewayOrderId) {
  const p = provider();
  if (p === 'none') return [];
  if (p === 'mock') return mockPayments.get(gatewayOrderId) || [];
  const r = await rzp(`/orders/${encodeURIComponent(gatewayOrderId)}/payments`);
  return (r.items || []).map((x) => ({ id: x.id, status: x.status, amount: x.amount, method: x.method, errorDescription: x.error_description }));
}

export async function refundPayment(paymentId, { amount, receipt, notes }) {
  const p = provider();
  if (p === 'none') throw ApiError.conflict('Online payment is not available');
  if (p === 'mock') return { id: `rfnd_mock_${crypto.randomBytes(8).toString('base64url')}`, status: 'processed' };
  const r = await rzp(`/payments/${encodeURIComponent(paymentId)}/refund`, { method: 'POST', body: { amount, receipt: String(receipt).slice(0, 40), notes } });
  return { id: r.id, status: r.status === 'processed' ? 'processed' : 'pending' };
}
