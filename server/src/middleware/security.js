import { rateLimit } from 'express-rate-limit';
import { env } from '../config/env.js';

const SKIP_KEYS = /pass(word)?/i;

function clean(value, key) {
  if (Array.isArray(value)) return value.map((v) => clean(v, key));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (k.startsWith('$') || k.includes('.')) continue; // NoSQL operator / path injection
      out[k] = clean(v, k);
    }
    return out;
  }
  if (typeof value === 'string' && !SKIP_KEYS.test(key || '')) {
    return value.replace(/<\/?[a-z][^>]*>/gi, '').replace(/javascript:/gi, ''); // strip HTML tags (XSS)
  }
  return value;
}

/** Strips $-operators / dotted keys and HTML tags from body, params and query. */
export function sanitizeInput(req, _res, next) {
  if (req.body) req.body = clean(req.body);
  if (req.params) req.params = clean(req.params);
  Object.defineProperty(req, 'query', { value: clean({ ...req.query }), writable: true, configurable: true });
  next();
}

const limiter = (opts) =>
  rateLimit({
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    skip: () => env.isTest && !process.env.TEST_RATE_LIMIT,
    message: { success: false, error: { code: 'RATE_LIMITED', message: 'Too many requests, please slow down.' } },
    ...opts,
  });

export const globalLimiter = limiter({ windowMs: 60_000, limit: 600 });
export const authLimiter = limiter({ windowMs: 15 * 60_000, limit: 30 });
