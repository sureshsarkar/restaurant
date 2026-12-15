import { MOUNTS } from '../routes/index.js';

const PUBLIC_PREFIXES = ['/public'];
const PUBLIC_PATHS = new Set(['/auth/login', '/auth/refresh', '/auth/logout', '/auth/forgot-password', '/auth/reset-password']);
const TAGS = {
  '/auth': 'Authentication', '/users': 'Staff accounts', '/restaurants': 'Restaurant', '/branches': 'Branches', '/settings': 'Settings',
  '/tables': 'Tables & QR', '/categories': 'Menu', '/menu': 'Menu', '/uploads': 'Uploads', '/public': 'Guest ordering (no login)',
  '/table-sessions': 'Table sessions', '/orders': 'Orders', '/coupons': 'Coupons', '/kitchen': 'Kitchen', '/payments': 'Payments',
  '/refunds': 'Refunds', '/invoices': 'Invoices', '/waiter': 'Waiter & floor', '/register': 'Cash register', '/inventory': 'Inventory',
  '/employees': 'Employees', '/customers': 'Customers & loyalty', '/reservations': 'Reservations', '/analytics': 'Analytics & reports', '/expenses': 'Expenses',
};

let cached;
/** Builds an OpenAPI 3 document from the mounted Express routers (paths and methods are always current; bodies are described in docs/). */
export function buildOpenApi() {
  if (cached) return cached;
  const paths = {};
  const add = (full, method, tag, open) => {
    const path = full.replace(/\/+$/, '').replace(/:(\w+)/g, '{$1}') || '/';
    const params = [...path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: 'path', required: true, schema: { type: 'string' } }));
    paths[`/api${path}`] ??= {};
    paths[`/api${path}`][method] = {
      tags: [tag],
      summary: `${method.toUpperCase()} /api${path}`,
      parameters: params,
      ...(open ? { security: [] } : {}),
      responses: { 200: { description: 'Success: { success: true, data, meta? }' }, 400: { description: 'Validation error' }, 401: { description: 'Not signed in' }, 403: { description: 'Not allowed' }, 404: { description: 'Not found' } },
    };
  };
  for (const [prefix, router] of MOUNTS) {
    for (const layer of router.stack) {
      if (!layer.route) continue;
      for (const m of Object.keys(layer.route.methods)) {
        if (!['get', 'post', 'put', 'patch', 'delete'].includes(m)) continue;
        const full = `${prefix}${layer.route.path === '/' ? '' : layer.route.path}`;
        add(full, m, TAGS[prefix] || prefix, PUBLIC_PREFIXES.includes(prefix) || PUBLIC_PATHS.has(full));
      }
    }
  }
  paths['/api/webhooks/razorpay'] = { post: { tags: ['Payments'], summary: 'Razorpay webhook (signature-verified raw body)', security: [], responses: { 200: { description: 'Accepted' }, 400: { description: 'Bad signature' } } } };
  cached = {
    openapi: '3.0.3',
    info: { title: 'Smart Restaurant API', version: '1.0.0', description: 'Every response is `{ success, data }` or `{ success: false, error: { code, message } }`. Money is integer paise. Staff routes need `Authorization: Bearer <access token>` from `/api/auth/login`; guest routes use the table-session token. Permissions per role are listed in docs/ARCHITECTURE.md. Live events are on Socket.IO, not here.' },
    servers: [{ url: '/' }],
    components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
    security: [{ bearerAuth: [] }],
    paths: Object.fromEntries(Object.entries(paths).sort(([a], [b]) => a.localeCompare(b))),
  };
  return cached;
}
