import { Router } from 'express';
import authRoutes from './auth.routes.js';
import userRoutes from './user.routes.js';
import branchRoutes from './branch.routes.js';
import restaurantRoutes from './restaurant.routes.js';
import settingsRoutes from './settings.routes.js';
import tableRoutes from './table.routes.js';
import uploadRoutes from './upload.routes.js';
import publicRoutes from './public.routes.js';
import tableSessionRoutes from './tableSession.routes.js';
import orderRoutes from './order.routes.js';
import couponRoutes from './coupon.routes.js';
import kitchenRoutes from './kitchen.routes.js';
import paymentRoutes from './payment.routes.js';
import refundRoutes from './refund.routes.js';
import invoiceRoutes from './invoice.routes.js';
import waiterRoutes from './waiter.routes.js';
import registerRoutes from './register.routes.js';
import inventoryRoutes from './inventory.routes.js';
import employeeRoutes from './employee.routes.js';
import customerRoutes from './customer.routes.js';
import reservationRoutes from './reservation.routes.js';
import analyticsRoutes from './analytics.routes.js';
import expenseRoutes from './expense.routes.js';
import { categoryRouter, menuRouter } from './menu.routes.js';

/** Every API area and its router. Also read by the OpenAPI generator, so the docs can't drift from what is mounted. */
export const MOUNTS = [
  ['/auth', authRoutes],
  ['/users', userRoutes],
  ['/restaurants', restaurantRoutes],
  ['/branches', branchRoutes],
  ['/settings', settingsRoutes],
  ['/tables', tableRoutes],
  ['/categories', categoryRouter],
  ['/menu', menuRouter],
  ['/uploads', uploadRoutes],
  ['/public', publicRoutes],
  ['/table-sessions', tableSessionRoutes],
  ['/orders', orderRoutes],
  ['/coupons', couponRoutes],
  ['/kitchen', kitchenRoutes],
  ['/payments', paymentRoutes],
  ['/refunds', refundRoutes],
  ['/invoices', invoiceRoutes],
  ['/waiter', waiterRoutes],
  ['/register', registerRoutes],
  ['/inventory', inventoryRoutes],
  ['/employees', employeeRoutes],
  ['/customers', customerRoutes],
  ['/reservations', reservationRoutes],
  ['/analytics', analyticsRoutes],
  ['/expenses', expenseRoutes],
];

const r = Router();
for (const [prefix, router] of MOUNTS) r.use(prefix, router);
// The gateway webhook (/api/webhooks/razorpay) is mounted in app.js, before the JSON parser.
export default r;
