import { z } from 'zod';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(5000),
  MONGO_URI: z.string().default('mongodb://127.0.0.1:27017/restaurant_rms'),
  CLIENT_URLS: z.string().default('http://localhost:5173'),
  JWT_ACCESS_SECRET: z.string().min(16).default('dev-access-secret-change-me-please'),
  JWT_TABLE_SECRET: z.string().min(16).default('dev-table-secret-change-me-please!'),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_DAYS: z.coerce.number().default(7),
  COOKIE_SECURE: z.enum(['true', 'false']).default('false'),
  COOKIE_SAMESITE: z.enum(['lax', 'strict', 'none']).default('lax'),
  MAX_FAILED_LOGINS: z.coerce.number().default(5),
  LOCKOUT_MINUTES: z.coerce.number().default(15),
  SMTP_HOST: z.string().optional(),
  SMTP_PORT: z.coerce.number().default(587),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  MAIL_FROM: z.string().default('Restaurant <no-reply@restaurant.local>'),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  // auto: Razorpay when keys are set, otherwise a clearly-labelled test gateway outside production, otherwise off.
  PAYMENT_GATEWAY: z.enum(['auto', 'razorpay', 'mock', 'none']).default('auto'),
  API_PUBLIC_URL: z.string().optional(), // public base URL of this API, used in shareable invoice links
  INVOICE_FONT_PATH: z.string().optional(), // optional TTF with the rupee sign; PDFs print "Rs." without it
  CLOUDINARY_URL: z.string().optional(),
  REDIS_URL: z.string().optional(),
  LOG_LEVEL: z.string().default('info'),
  DOCS_ENABLED: z.enum(['true', 'false']).optional(), // API docs at /api/docs; on by default outside production
  PUBLIC_APP_URL: z.string().optional(), // base URL encoded in table QR codes; defaults to first CLIENT_URLS entry
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const e = parsed.data;
if (e.NODE_ENV === 'production') {
  for (const k of ['JWT_ACCESS_SECRET', 'JWT_TABLE_SECRET']) {
    if (!process.env[k]) {
      console.error(`${k} must be set in production`);
      process.exit(1);
    }
  }
}

if (e.NODE_ENV === 'production') {
  if (e.JWT_ACCESS_SECRET.length < 32 || e.JWT_TABLE_SECRET.length < 32) { console.error('JWT secrets must be at least 32 characters in production'); process.exit(1); }
  if (e.JWT_ACCESS_SECRET === e.JWT_TABLE_SECRET) { console.error('JWT_ACCESS_SECRET and JWT_TABLE_SECRET must differ'); process.exit(1); }
  if (e.RAZORPAY_KEY_ID && !e.RAZORPAY_WEBHOOK_SECRET) { console.error('RAZORPAY_WEBHOOK_SECRET must be set in production when Razorpay is configured'); process.exit(1); }
}
if (e.NODE_ENV === 'production' && e.PAYMENT_GATEWAY === 'mock') {
  console.error('PAYMENT_GATEWAY=mock is for development and tests only');
  process.exit(1);
}
if (e.PAYMENT_GATEWAY === 'razorpay' && !(e.RAZORPAY_KEY_ID && e.RAZORPAY_KEY_SECRET)) {
  console.error('PAYMENT_GATEWAY=razorpay needs RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET');
  process.exit(1);
}

export const env = {
  ...e,
  isProd: e.NODE_ENV === 'production',
  isTest: e.NODE_ENV === 'test',
  clientUrls: e.CLIENT_URLS.split(',').map((s) => s.trim()).filter(Boolean),
  docsEnabled: e.DOCS_ENABLED ? e.DOCS_ENABLED === 'true' : e.NODE_ENV !== 'production',
  cookieSecure: e.COOKIE_SECURE === 'true' || e.NODE_ENV === 'production',
};
