import axios from 'axios';

const CSRF = { 'X-Requested-With': 'XMLHttpRequest' };
let accessToken = null;
let handlers = { onRefreshed: () => {}, onAuthFailure: () => {} };

export const setAccessToken = (t) => { accessToken = t; };
export const getAccessToken = () => accessToken;
export const registerAuthHandlers = (h) => { handlers = { ...handlers, ...h }; };

export const api = axios.create({ baseURL: import.meta.env.VITE_API_URL || '', withCredentials: true, timeout: 20000 });

api.interceptors.request.use((config) => {
  if (accessToken) config.headers.Authorization = `Bearer ${accessToken}`;
  return config;
});

let refreshing = null;
export function refreshSession() {
  // Single in-flight refresh shared by concurrent requests (refresh tokens rotate, so parallel calls would trip reuse detection).
  refreshing ??= axios
    .post(`${api.defaults.baseURL}/api/auth/refresh`, null, { withCredentials: true, headers: CSRF })
    .then((r) => {
      accessToken = r.data.data.accessToken;
      handlers.onRefreshed(r.data.data);
      return r.data.data;
    })
    .finally(() => { refreshing = null; });
  return refreshing;
}

api.interceptors.response.use(
  (r) => r,
  async (error) => {
    const { config, response } = error;
    const isAuthCall = config?.url?.startsWith('/api/auth/') && !config.url.includes('/auth/me') && !config.url.includes('/auth/sessions') && !config.url.includes('/auth/change-password');
    if (response?.status === 401 && config && !config._retried && !isAuthCall) {
      config._retried = true;
      try {
        await refreshSession();
        return api(config);
      } catch (e) {
        handlers.onAuthFailure();
        return Promise.reject(error);
      }
    }
    return Promise.reject(error);
  },
);

export const authApi = {
  login: (body) => api.post('/api/auth/login', body).then((r) => r.data.data),
  logout: () => api.post('/api/auth/logout', null, { headers: CSRF }),
  forgot: (email) => api.post('/api/auth/forgot-password', { email }).then((r) => r.data.data),
  reset: (token, password) => api.post('/api/auth/reset-password', { token, password }).then((r) => r.data.data),
  changePassword: (body) => api.post('/api/auth/change-password', body).then((r) => r.data.data),
  sessions: () => api.get('/api/auth/sessions').then((r) => r.data.data),
  revokeSession: (id) => api.delete(`/api/auth/sessions/${id}`),
};

export const usersApi = {
  list: (params) => api.get('/api/users', { params }).then((r) => r.data),
  create: (body) => api.post('/api/users', body).then((r) => r.data.data),
  update: (id, body) => api.patch(`/api/users/${id}`, body).then((r) => r.data.data),
  resetPassword: (id, body = {}) => api.post(`/api/users/${id}/reset-password`, body).then((r) => r.data.data),
  roles: () => api.get('/api/users/roles').then((r) => r.data.data),
  saveRole: (key, permissions) => api.put(`/api/users/roles/${key}`, { permissions }).then((r) => r.data.data),
  resetRole: (key) => api.delete(`/api/users/roles/${key}`).then((r) => r.data.data),
  auditLogs: (params) => api.get('/api/users/audit-logs', { params }).then((r) => r.data),
};


const unwrap = (r) => r.data.data;
export const branchesApi = {
  list: (all = false) => api.get('/api/branches', { params: all ? { all: true } : {} }).then(unwrap),
  create: (b) => api.post('/api/branches', b).then(unwrap),
  update: (id, b) => api.patch(`/api/branches/${id}`, b).then(unwrap),
};
export const restaurantApi = {
  me: () => api.get('/api/restaurants/me').then(unwrap),
  update: (b) => api.put('/api/restaurants/me', b).then(unwrap),
};
export const settingsApi = {
  get: () => api.get('/api/settings').then(unwrap),
  update: (b) => api.put('/api/settings', b).then(unwrap),
};
export const categoriesApi = {
  list: (branch) => api.get('/api/categories', { params: { branch, all: true } }).then(unwrap),
  create: (b) => api.post('/api/categories', b).then(unwrap),
  update: (id, b) => api.patch(`/api/categories/${id}`, b).then(unwrap),
  remove: (id) => api.delete(`/api/categories/${id}`).then(unwrap),
};
export const menuApi = {
  list: (params) => api.get('/api/menu', { params: { limit: 200, all: true, ...params } }).then((r) => r.data),
  create: (b) => api.post('/api/menu', b).then(unwrap),
  update: (id, b) => api.patch(`/api/menu/${id}`, b).then(unwrap),
  setAvailability: (id, isAvailable) => api.patch(`/api/menu/${id}/availability`, { isAvailable }).then(unwrap),
  archive: (id) => api.delete(`/api/menu/${id}`).then(unwrap),
};
export const tablesApi = {
  list: (branch) => api.get('/api/tables', { params: { branch, all: true } }).then(unwrap),
  create: (b) => api.post('/api/tables', b).then(unwrap),
  bulk: (b) => api.post('/api/tables/bulk', b).then(unwrap),
  update: (id, b) => api.patch(`/api/tables/${id}`, b).then(unwrap),
  regenerate: (id) => api.post(`/api/tables/${id}/qr/regenerate`).then(unwrap),
  revoke: (id) => api.post(`/api/tables/${id}/qr/revoke`).then(unwrap),
};
export const uploadApi = {
  image: (file, folder = 'misc') => {
    const fd = new FormData();
    fd.append('file', file);
    return api.post('/api/uploads/image', fd, { params: { folder } }).then(unwrap);
  },
};

/** Fetches an authenticated binary (PNG/PDF) as a blob. */
export const fetchBlob = (path, params) => api.get(path, { params, responseType: 'blob' }).then((r) => r.data);
export async function downloadBlob(path, filename, params) {
  const url = URL.createObjectURL(await fetchBlob(path, params));
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
/** Opens a PDF in a new tab (for printing). Opens the tab synchronously to avoid pop-up blockers. */
export async function openBlob(path, params) {
  const w = window.open('', '_blank');
  try {
    const url = URL.createObjectURL(await fetchBlob(path, params));
    if (w) w.location.href = url; else window.location.href = url;
  } catch (e) { w?.close(); throw e; }
}

export const ordersApi = {
  list: (params) => api.get('/api/orders', { params }).then((r) => r.data),
  get: (id) => api.get(`/api/orders/${id}`).then(unwrap),
  setStatus: (id, status, reason) => api.patch(`/api/orders/${id}/status`, { status, reason }).then(unwrap),
};

export const couponsApi = {
  list: (params) => api.get('/api/coupons', { params: { limit: 100, ...params } }).then(unwrap),
  create: (b) => api.post('/api/coupons', b).then(unwrap),
  update: (id, b) => api.patch(`/api/coupons/${id}`, b).then(unwrap),
  remove: (id) => api.delete(`/api/coupons/${id}`).then(unwrap),
};

export const kitchenApi = {
  board: (params) => api.get('/api/kitchen/board', { params }).then(unwrap),
  setStatus: (id, status) => api.patch(`/api/kitchen/tickets/${id}/status`, { status }).then(unwrap),
  setPriority: (id, priority) => api.patch(`/api/kitchen/tickets/${id}/priority`, { priority }).then(unwrap),
};

export const paymentsApi = {
  list: (params) => api.get('/api/payments', { params }).then(unwrap),
  record: (body, key) => api.post('/api/payments', body, { headers: key ? { 'Idempotency-Key': key } : {} }).then(unwrap),
  reconciliation: (params) => api.get('/api/payments/reconciliation', { params }).then(unwrap),
  markReconciled: (ids) => api.post('/api/payments/reconcile', { ids }).then(unwrap),
  recover: () => api.post('/api/payments/recover').then(unwrap),
};
export const refundsApi = {
  list: (params) => api.get('/api/refunds', { params }).then(unwrap),
  create: (body, key) => api.post('/api/refunds', body, { headers: key ? { 'Idempotency-Key': key } : {} }).then(unwrap),
};
export const invoicesApi = {
  list: (params) => api.get('/api/invoices', { params }).then(unwrap),
  get: (id) => api.get(`/api/invoices/${id}`).then(unwrap),
  create: (orderIds) => api.post('/api/invoices', { orderIds }).then(unwrap),
  email: (id, to) => api.post(`/api/invoices/${id}/email`, { to: to || undefined }).then(unwrap),
  share: (id) => api.post(`/api/invoices/${id}/share`).then(unwrap),
  unshare: (id) => api.delete(`/api/invoices/${id}/share`).then(unwrap),
  pdfPath: (id) => `/api/invoices/${id}/pdf`,
};

// ---- Phase 6: floor, waiter, staff order entry (POS) and cash register ----
export const floorApi = {
  floor: (branch) => api.get('/api/tables/floor', { params: { branch } }).then(unwrap),
  detail: (id) => api.get(`/api/tables/${id}/detail`).then(unwrap),
  transfer: (from, to) => api.post('/api/tables/transfer', { from, to }).then(unwrap),
  merge: (primary, tables) => api.post('/api/tables/merge', { primary, tables }).then(unwrap),
  unmerge: (id) => api.post(`/api/tables/${id}/unmerge`).then(unwrap),
  closeSession: (id, note) => api.post(`/api/tables/${id}/close-session`, { note: note || undefined }).then(unwrap),
  assign: (id, waiter) => api.post(`/api/tables/${id}/assign`, { waiter }).then(unwrap),
  cleaning: (id, needed) => api.post(`/api/tables/${id}/cleaning`, { needed }).then(unwrap),
  reserve: (id, reserved) => api.post(`/api/tables/${id}/reserve`, { reserved }).then(unwrap),
  requestBill: (id) => api.post(`/api/tables/${id}/request-bill`).then(unwrap),
};
export const staffOrdersApi = {
  place: (body, key) => api.post('/api/orders/staff', body, { headers: { 'Idempotency-Key': key } }).then(unwrap),
  quote: (body) => api.post('/api/orders/staff/quote', body).then(unwrap),
};
export const waiterApi = {
  overview: (branch, scope) => api.get('/api/waiter/overview', { params: { branch, scope } }).then(unwrap),
  history: (branch, date) => api.get('/api/waiter/history', { params: { branch, date } }).then(unwrap),
  setRequest: (id, status) => api.patch(`/api/waiter/requests/${id}`, { status }).then(unwrap),
  notifications: (branch) => api.get('/api/waiter/notifications', { params: { branch } }).then(unwrap),
  readNotifications: (ids) => api.post('/api/waiter/notifications/read', { ids }).then(unwrap),
};
export const registerApi = {
  current: (branch) => api.get('/api/register/current', { params: { branch } }).then(unwrap),
  open: (branch, openingCash) => api.post('/api/register/open', { branch, openingCash }).then(unwrap),
  movement: (branch, body) => api.post('/api/register/movements', { branch, ...body }).then(unwrap),
  close: (branch, countedCash, note) => api.post('/api/register/close', { branch, countedCash, note: note || undefined }).then(unwrap),
  list: (params) => api.get('/api/register', { params }).then((r) => r.data),
  get: (id) => api.get(`/api/register/${id}`).then(unwrap),
  daily: (branch, date) => api.get('/api/register/daily', { params: { branch, date } }).then(unwrap),
};

// ---- Phase 7 ----
const page = (r) => r.data; // { data, meta, summary? }
export const inventoryApi = {
  stock: (params) => api.get('/api/inventory/stock', { params }).then(unwrap),
  createIngredient: (b) => api.post('/api/inventory/ingredients', b).then(unwrap),
  updateIngredient: (id, b) => api.patch(`/api/inventory/ingredients/${id}`, b).then(unwrap),
  setReorder: (id, branch, reorderLevel) => api.put(`/api/inventory/stock/${id}/reorder`, { branch, reorderLevel }).then(unwrap),
  adjust: (b) => api.post('/api/inventory/adjust', b).then(unwrap),
  wastage: (b) => api.post('/api/inventory/wastage', b).then(unwrap),
  movements: (params) => api.get('/api/inventory/movements', { params }).then(page),
  suppliers: (all) => api.get('/api/inventory/suppliers', { params: { all } }).then(unwrap),
  saveSupplier: (id, b) => (id ? api.patch(`/api/inventory/suppliers/${id}`, b) : api.post('/api/inventory/suppliers', b)).then(unwrap),
  purchases: (params) => api.get('/api/inventory/purchases', { params }).then(page),
  purchase: (id) => api.get(`/api/inventory/purchases/${id}`).then(unwrap),
  createPurchase: (b) => api.post('/api/inventory/purchases', b).then(unwrap),
  purchaseAction: (id, action) => api.post(`/api/inventory/purchases/${id}/${action}`).then(unwrap),
  recipes: () => api.get('/api/inventory/recipes').then(unwrap),
  recipe: (menuItemId) => api.get(`/api/inventory/recipes/${menuItemId}`).then(unwrap),
  saveRecipe: (menuItemId, b) => api.put(`/api/inventory/recipes/${menuItemId}`, b).then(unwrap),
  deleteRecipe: (menuItemId) => api.delete(`/api/inventory/recipes/${menuItemId}`).then(unwrap),
  consumption: (params) => api.get('/api/inventory/reports/consumption', { params }).then(unwrap),
  expiry: (params) => api.get('/api/inventory/reports/expiry', { params }).then(unwrap),
};
export const employeesApi = {
  list: (branch) => api.get('/api/employees', { params: { branch } }).then(unwrap),
  detail: (userId) => api.get(`/api/employees/${userId}`).then(unwrap),
  updateProfile: (userId, b) => api.patch(`/api/employees/${userId}`, b).then(unwrap),
  setTables: (userId, tables) => api.put(`/api/employees/${userId}/tables`, { tables }).then(unwrap),
  attendance: (params) => api.get('/api/employees/attendance', { params }).then(unwrap),
  mark: (b) => api.post('/api/employees/attendance', b).then(unwrap),
  shifts: (params) => api.get('/api/employees/shifts', { params }).then(unwrap),
  addShift: (b) => api.post('/api/employees/shifts', b).then(unwrap),
  removeShift: (id) => api.delete(`/api/employees/shifts/${id}`).then(unwrap),
  leaves: (params) => api.get('/api/employees/leaves', { params }).then(unwrap),
  decideLeave: (b) => api.post('/api/employees/leaves/decide', b).then(unwrap),
  payroll: (params) => api.get('/api/employees/payroll', { params }).then(unwrap),
  paySalary: (b) => api.post('/api/employees/payroll/pay', b).then(unwrap),
  performance: (params) => api.get('/api/employees/performance', { params }).then(unwrap),
  // self service
  checkIn: () => api.post('/api/employees/me/check-in').then(unwrap),
  checkOut: () => api.post('/api/employees/me/check-out').then(unwrap),
  myAttendance: (month) => api.get('/api/employees/me/attendance', { params: { month } }).then(unwrap),
  myShifts: (params) => api.get('/api/employees/me/shifts', { params }).then(unwrap),
  myLeaves: () => api.get('/api/employees/me/leaves').then(unwrap),
  requestLeave: (b) => api.post('/api/employees/me/leaves', b).then(unwrap),
};
export const customersApi = {
  list: (params) => api.get('/api/customers', { params }).then(page),
  lookup: (phone) => api.get('/api/customers/lookup', { params: { phone } }).then(unwrap),
  detail: (id) => api.get(`/api/customers/${id}`).then(unwrap),
  update: (id, b) => api.patch(`/api/customers/${id}`, b).then(unwrap),
  adjustPoints: (id, b) => api.post(`/api/customers/${id}/points`, b).then(unwrap),
  forget: (id) => api.delete(`/api/customers/${id}`).then(unwrap),
  analytics: (from, to) => api.get('/api/customers/analytics', { params: { from, to } }).then(unwrap),
  reviews: (params) => api.get('/api/customers/reviews', { params }).then(page),
  setReviewVisible: (id, isVisible) => api.patch(`/api/customers/reviews/${id}`, { isVisible }).then(unwrap),
};
export const reservationsApi = {
  list: (params) => api.get('/api/reservations', { params }).then(unwrap),
  availability: (params) => api.get('/api/reservations/availability', { params }).then(unwrap),
  create: (b) => api.post('/api/reservations', b).then(unwrap),
  update: (id, b) => api.patch(`/api/reservations/${id}`, b).then(unwrap),
  cancel: (id, reason) => api.post(`/api/reservations/${id}/cancel`, { reason }).then(unwrap),
  noShow: (id) => api.post(`/api/reservations/${id}/no-show`).then(unwrap),
  seat: (id, table) => api.post(`/api/reservations/${id}/seat`, { table }).then(unwrap),
  walkIn: (b) => api.post('/api/reservations/walk-in', b).then(unwrap),
  waitlist: (branch) => api.get('/api/reservations/waitlist', { params: { branch } }).then(unwrap),
  addWaiting: (b) => api.post('/api/reservations/waitlist', b).then(unwrap),
  removeWaiting: (id, reason) => api.post(`/api/reservations/waitlist/${id}/remove`, { reason }).then(unwrap),
};

export const analyticsApi = {
  overview: (p) => api.get('/api/analytics/overview', { params: p }).then(unwrap),
  sales: (p) => api.get('/api/analytics/sales', { params: p }).then(unwrap),
  revenueVsExpenses: (p) => api.get('/api/analytics/revenue-vs-expenses', { params: p }).then(unwrap),
  breakdown: (kind, p) => api.get('/api/analytics/breakdown', { params: { ...p, kind } }).then(unwrap),
  branches: (p) => api.get('/api/analytics/branches', { params: p }).then(unwrap),
  reports: () => api.get('/api/analytics/reports').then(unwrap),
  report: (key, p) => api.get(`/api/analytics/reports/${key}`, { params: p }).then(unwrap),
  download: (key, format, p) => downloadBlob(`/api/analytics/reports/${key}`, `${key}_${p.from}_${p.to}.${format}`, { ...p, format }),
};
export const expensesApi = {
  list: (p) => api.get('/api/expenses', { params: p }).then((r) => ({ items: r.data.data, meta: r.data.meta, summary: r.data.summary })),
  create: (b) => api.post('/api/expenses', b).then(unwrap),
  update: (id, b) => api.patch(`/api/expenses/${id}`, b).then(unwrap),
  void: (id, reason) => api.post(`/api/expenses/${id}/void`, { reason }).then(unwrap),
};
