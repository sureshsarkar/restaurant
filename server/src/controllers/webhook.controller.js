import crypto from 'node:crypto';
import { WebhookEvent } from '../models/index.js';
import * as gateway from '../services/gateway.service.js';
import * as payments from '../services/payment.service.js';
import * as refunds from '../services/refund.service.js';
import { logger } from '../config/logger.js';

const STALE_MS = 2 * 60_000;

/**
 * Razorpay webhook. Mounted with express.raw() so the signature is checked against the exact bytes that were sent.
 * Answers 2xx only when the event is fully handled (or can never succeed), so the provider keeps retrying otherwise.
 */
export async function razorpayWebhook(req, res) {
  const raw = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : '';
  if (!gateway.verifyWebhookSignature(raw, req.get('x-razorpay-signature'))) {
    logger.warn({ ip: req.ip }, 'webhook rejected: bad signature');
    return res.status(400).json({ success: false, error: { code: 'BAD_SIGNATURE', message: 'Invalid signature' } });
  }
  let body;
  try { body = JSON.parse(raw); } catch { return res.status(400).json({ success: false, error: { code: 'BAD_REQUEST', message: 'Invalid JSON' } }); }

  const eventId = req.get('x-razorpay-event-id') || crypto.createHash('sha256').update(raw).digest('hex');
  try {
    await WebhookEvent.create({ provider: 'razorpay', eventId, type: body.event });
  } catch (err) {
    if (err.code !== 11000) throw err;
    const prior = await WebhookEvent.findOne({ provider: 'razorpay', eventId });
    if (prior?.status === 'done') return res.json({ success: true, duplicate: true });
    if (prior && Date.now() - prior.updatedAt.getTime() < STALE_MS) return res.status(409).json({ success: false, error: { code: 'IN_PROGRESS', message: 'Event is being processed' } });
    await WebhookEvent.updateOne({ _id: prior._id }, { status: 'processing' }); // a previous attempt died: take over
  }

  try {
    const outcome = (await payments.handleGatewayEvent(body)) || (await refunds.handleRefundEvent(body)) || 'ignored';
    await WebhookEvent.updateOne({ provider: 'razorpay', eventId }, { status: 'done' });
    return res.json({ success: true, outcome });
  } catch (err) {
    if (err.code === 'AMOUNT_MISMATCH' || err.code === 'CONFLICT') {
      // Retrying cannot fix these; they are logged and show up in reconciliation.
      await WebhookEvent.updateOne({ provider: 'razorpay', eventId }, { status: 'done' });
      return res.json({ success: true, outcome: 'rejected' });
    }
    logger.error({ err, eventId }, 'webhook processing failed');
    await WebhookEvent.deleteOne({ provider: 'razorpay', eventId }).catch(() => {});
    return res.status(500).json({ success: false, error: { code: 'INTERNAL', message: 'Could not process event' } });
  }
}
