// Role keys, permission keys and the default role -> permission matrix.
// Shared by server (authorization) and client (menu/route gating).

export const ROLES = Object.freeze({
  SUPER_ADMIN: 'super_admin',
  OWNER: 'owner',
  MANAGER: 'manager',
  KITCHEN: 'kitchen',
  WAITER: 'waiter',
  CASHIER: 'cashier',
  CUSTOMER: 'customer',
});

export const ROLE_LIST = Object.values(ROLES);

// Higher number = more privileged. Users may only manage users of strictly lower rank
// (super_admin may manage everyone).
export const ROLE_RANK = Object.freeze({
  [ROLES.SUPER_ADMIN]: 100,
  [ROLES.OWNER]: 80,
  [ROLES.MANAGER]: 60,
  [ROLES.CASHIER]: 40,
  [ROLES.KITCHEN]: 30,
  [ROLES.WAITER]: 30,
  [ROLES.CUSTOMER]: 0,
});

export const ROLE_LABELS = Object.freeze({
  [ROLES.SUPER_ADMIN]: 'Super Admin',
  [ROLES.OWNER]: 'Restaurant Owner',
  [ROLES.MANAGER]: 'Restaurant Manager',
  [ROLES.KITCHEN]: 'Kitchen Staff / Chef',
  [ROLES.WAITER]: 'Waiter',
  [ROLES.CASHIER]: 'Cashier',
  [ROLES.CUSTOMER]: 'Customer',
});

// Staff roles that can be created through the employee-management screens.
export const STAFF_ROLES = [ROLES.OWNER, ROLES.MANAGER, ROLES.KITCHEN, ROLES.WAITER, ROLES.CASHIER];

// Where each role lands after login (client route).
export const ROLE_HOME = Object.freeze({
  [ROLES.SUPER_ADMIN]: '/admin',
  [ROLES.OWNER]: '/admin',
  [ROLES.MANAGER]: '/admin',
  [ROLES.KITCHEN]: '/kitchen',
  [ROLES.WAITER]: '/waiter',
  [ROLES.CASHIER]: '/pos',
  [ROLES.CUSTOMER]: '/',
});

export const PERMISSIONS = Object.freeze({
  RESTAURANTS_MANAGE: 'restaurants:manage',
  BRANCHES_MANAGE: 'branches:manage',
  USERS_READ: 'users:read',
  USERS_MANAGE: 'users:manage',
  ROLES_MANAGE: 'roles:manage',
  AUDIT_READ: 'audit:read',
  SETTINGS_MANAGE: 'settings:manage',
  TABLES_READ: 'tables:read',
  TABLES_MANAGE: 'tables:manage',
  TABLES_OPERATE: 'tables:operate', // floor work: transfer, merge, close a dining session, cleaning, claim a table
  MENU_READ: 'menu:read',
  MENU_MANAGE: 'menu:manage',
  MENU_AVAILABILITY: 'menu:availability',
  ORDERS_READ: 'orders:read',
  ORDERS_CREATE: 'orders:create',
  ORDERS_UPDATE: 'orders:update',
  ORDERS_CANCEL: 'orders:cancel',
  KITCHEN_VIEW: 'kitchen:view',
  KITCHEN_UPDATE: 'kitchen:update',
  SERVE_ORDERS: 'orders:serve',
  PAYMENTS_READ: 'payments:read',
  PAYMENTS_TAKE: 'payments:take',
  REFUNDS_MANAGE: 'refunds:manage',
  INVOICES_READ: 'invoices:read',
  INVOICES_MANAGE: 'invoices:manage',
  DISCOUNTS_APPLY: 'discounts:apply',
  COUPONS_MANAGE: 'coupons:manage',
  INVENTORY_READ: 'inventory:read',
  INVENTORY_MANAGE: 'inventory:manage',
  EMPLOYEES_MANAGE: 'employees:manage',
  RESERVATIONS_MANAGE: 'reservations:manage',
  CUSTOMERS_READ: 'customers:read',
  CUSTOMERS_MANAGE: 'customers:manage',
  EXPENSES_MANAGE: 'expenses:manage',
  ANALYTICS_READ: 'analytics:read',
  REGISTER_MANAGE: 'register:manage',
});

const P = PERMISSIONS;
const all = Object.values(P);

export const DEFAULT_ROLE_PERMISSIONS = Object.freeze({
  [ROLES.SUPER_ADMIN]: all,
  [ROLES.OWNER]: all.filter((p) => p !== P.RESTAURANTS_MANAGE),
  [ROLES.MANAGER]: all.filter(
    (p) => ![P.RESTAURANTS_MANAGE, P.BRANCHES_MANAGE, P.ROLES_MANAGE, P.SETTINGS_MANAGE].includes(p),
  ),
  [ROLES.KITCHEN]: [P.KITCHEN_VIEW, P.KITCHEN_UPDATE, P.ORDERS_READ, P.MENU_READ, P.MENU_AVAILABILITY, P.INVENTORY_READ],
  [ROLES.WAITER]: [
    P.TABLES_READ, P.TABLES_OPERATE, P.MENU_READ, P.ORDERS_READ, P.ORDERS_CREATE, P.ORDERS_UPDATE, P.SERVE_ORDERS,
    P.KITCHEN_VIEW, P.RESERVATIONS_MANAGE,
  ],
  [ROLES.CASHIER]: [
    P.TABLES_READ, P.TABLES_OPERATE, P.MENU_READ, P.ORDERS_READ, P.ORDERS_CREATE, P.ORDERS_UPDATE, P.SERVE_ORDERS, P.PAYMENTS_READ,
    P.PAYMENTS_TAKE, P.INVOICES_READ, P.INVOICES_MANAGE, P.REGISTER_MANAGE, P.CUSTOMERS_READ,
    P.CUSTOMERS_MANAGE, P.RESERVATIONS_MANAGE,
  ],
  [ROLES.CUSTOMER]: [],
});

export function hasPermission(permissions, needed) {
  if (!permissions) return false;
  const list = Array.isArray(needed) ? needed : [needed];
  return list.every((p) => permissions.includes(p));
}
