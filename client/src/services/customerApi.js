import axios from 'axios';

const http = axios.create({ baseURL: import.meta.env.VITE_API_URL || '', timeout: 20000 });
let qrToken = null;
let sessionToken = null;
let rejoining = null;

export const getSessionToken = () => sessionToken;
const unwrap = (r) => r.data.data;

export async function join(qr) {
  qrToken = qr;
  const data = await http.post('/api/table-sessions/join', { token: qr }).then(unwrap);
  sessionToken = data.sessionToken;
  return data;
}

http.interceptors.request.use((c) => {
  if (sessionToken) c.headers['X-Table-Session'] = sessionToken;
  return c;
});

// When the table session expires (QR regenerated, session recycled) silently rejoin with the scanned QR and retry once.
http.interceptors.response.use(undefined, async (error) => {
  const { config, response } = error;
  if (response?.status === 401 && response.data?.error?.code === 'SESSION_EXPIRED' && qrToken && config && !config._retried) {
    config._retried = true;
    try {
      rejoining ??= join(qrToken).finally(() => { rejoining = null; });
      await rejoining;
      return http(config);
    } catch { /* fall through to the original error */ }
  }
  return Promise.reject(error);
});

export const guestApi = {
  menu: () => http.get('/api/public/menu').then(unwrap),
  quote: (body) => http.post('/api/public/quote', body).then(unwrap),
  placeOrder: (body, key) => http.post('/api/public/orders', body, { headers: { 'Idempotency-Key': key } }).then(unwrap),
  orders: () => http.get('/api/public/orders').then(unwrap),
  cancel: (id, reason) => http.post(`/api/public/orders/${id}/cancel`, { reason }).then(unwrap),
  request: (type) => http.post('/api/public/requests', { type }).then(unwrap),
  review: (body) => http.post('/api/public/reviews', body).then(unwrap),
};

export const payApi = {
  bill: () => http.get('/api/public/bill').then(unwrap),
  intent: (body, key) => http.post('/api/public/payments/intent', body, { headers: { 'Idempotency-Key': key } }).then(unwrap),
  verify: (body) => http.post('/api/public/payments/verify', body).then(unwrap),
  failed: (body) => http.post('/api/public/payments/failed', body).then(unwrap),
  status: (id) => http.get(`/api/public/payments/${id}`).then(unwrap),
  mockComplete: (body) => http.post('/api/public/payments/mock-complete', body).then(unwrap),
  /** Invoice PDF as a blob URL (the table-session header cannot be sent by a plain link). */
  invoiceUrl: async (id, format = 'a4') => URL.createObjectURL((await http.get(`/api/public/invoices/${id}/pdf`, { params: { format }, responseType: 'blob' })).data),
};
