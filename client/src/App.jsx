import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { Toaster } from 'sonner';
import { PERMISSIONS as P, ROLE_HOME } from '@rms/shared';
import { bootstrap } from '@/features/auth/authSlice';
import { useAuth } from '@/hooks/useAuth';
import { GuestOnly, RequireAuth, FullPageSpinner } from '@/routes/guards';
import DashboardLayout from '@/layouts/DashboardLayout';
import Login from '@/pages/Login';
import ForgotPassword from '@/pages/ForgotPassword';
import ResetPassword from '@/pages/ResetPassword';
import Profile from '@/pages/Profile';
import Staff from '@/pages/Staff';
import Roles from '@/pages/Roles';
import AuditLog from '@/pages/AuditLog';
import Menu from '@/pages/Menu';
import Tables from '@/pages/Tables';
import Settings from '@/pages/Settings';
import Orders from '@/pages/Orders';
import Kitchen from '@/pages/Kitchen';
import Coupons from '@/pages/Coupons';
import Billing from '@/pages/Billing';
import PaymentsPage from '@/pages/Payments';
import Invoices from '@/pages/Invoices';
import Floor from '@/pages/Floor';
import Waiter from '@/pages/Waiter';
import Pos from '@/pages/Pos';
import Register from '@/pages/Register';
import Inventory from '@/pages/Inventory';
import Employees from '@/pages/Employees';
import Customers from '@/pages/Customers';
import Reservations from '@/pages/Reservations';
import Expenses from '@/pages/Expenses';
import Reports from '@/pages/Reports';
import { BranchProvider } from '@/features/branch/BranchContext';
const CustomerApp = lazy(() => import('@/pages/customer/CustomerApp'));
import { AdminHome, ComingSoon, Forbidden, NotFound } from '@/pages/Misc';

function Home() {
  const { isAuthed, user, status } = useAuth();
  if (status === 'loading') return <FullPageSpinner />;
  return <Navigate to={isAuthed ? ROLE_HOME[user.role] || '/profile' : '/login'} replace />;
}

export default function App() {
  const dispatch = useDispatch();
  useEffect(() => { dispatch(bootstrap()); }, [dispatch]);

  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/m/:token" element={<Suspense fallback={<FullPageSpinner />}><CustomerApp /></Suspense>} />
        <Route element={<GuestOnly />}>
          <Route path="/login" element={<Login />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
        </Route>
        <Route path="/reset-password/:token" element={<ResetPassword />} />

        <Route element={<RequireAuth />}>
          <Route element={<BranchProvider><DashboardLayout /></BranchProvider>}>
            <Route path="/profile" element={<Profile />} />
            <Route element={<RequireAuth need={[P.KITCHEN_VIEW]} />}><Route path="/kitchen" element={<Kitchen />} /></Route>
            <Route element={<RequireAuth need={[P.TABLES_OPERATE, P.ORDERS_CREATE]} />}><Route path="/waiter" element={<Waiter />} /></Route>
            <Route element={<RequireAuth need={[P.ORDERS_CREATE, P.PAYMENTS_TAKE]} />}><Route path="/pos" element={<Pos />} /></Route>
            <Route element={<RequireAuth need={[P.REGISTER_MANAGE]} />}><Route path="/pos/register" element={<Register />} /></Route>
            <Route element={<RequireAuth need={[P.TABLES_READ]} />}><Route path="/admin/floor" element={<Floor />} /></Route>
            <Route element={<RequireAuth need={[P.ANALYTICS_READ]} />}><Route path="/admin" element={<AdminHome />} /></Route>
            <Route element={<RequireAuth need={[P.ORDERS_READ]} />}><Route path="/admin/orders" element={<Orders />} /></Route>
            <Route element={<RequireAuth need={[P.PAYMENTS_TAKE]} />}><Route path="/admin/billing" element={<Billing />} /></Route>
            <Route element={<RequireAuth need={[P.PAYMENTS_READ]} />}><Route path="/admin/payments" element={<PaymentsPage />} /></Route>
            <Route element={<RequireAuth need={[P.INVOICES_READ]} />}><Route path="/admin/invoices" element={<Invoices />} /></Route>
            <Route element={<RequireAuth need={[P.EXPENSES_MANAGE]} />}><Route path="/admin/expenses" element={<Expenses />} /></Route>
            <Route element={<RequireAuth need={[P.ANALYTICS_READ]} />}><Route path="/admin/reports" element={<Reports />} /></Route>
            <Route element={<RequireAuth need={[P.INVENTORY_READ]} />}><Route path="/admin/inventory" element={<Inventory />} /></Route>
            <Route element={<RequireAuth need={[P.EMPLOYEES_MANAGE]} />}><Route path="/admin/employees" element={<Employees />} /></Route>
            <Route element={<RequireAuth need={[P.CUSTOMERS_READ]} />}><Route path="/admin/customers" element={<Customers />} /></Route>
            <Route element={<RequireAuth need={[P.RESERVATIONS_MANAGE]} />}><Route path="/admin/reservations" element={<Reservations />} /></Route>
            <Route element={<RequireAuth need={[P.MENU_READ]} />}><Route path="/admin/menu" element={<Menu />} /></Route>
            <Route element={<RequireAuth need={[P.COUPONS_MANAGE]} />}><Route path="/admin/coupons" element={<Coupons />} /></Route>
            <Route element={<RequireAuth need={[P.TABLES_MANAGE]} />}><Route path="/admin/tables" element={<Tables />} /></Route>
            <Route element={<RequireAuth need={[P.SETTINGS_MANAGE]} />}><Route path="/admin/settings" element={<Settings />} /></Route>
            <Route element={<RequireAuth need={[P.USERS_READ]} />}><Route path="/admin/staff" element={<Staff />} /></Route>
            <Route element={<RequireAuth need={[P.ROLES_MANAGE]} />}><Route path="/admin/roles" element={<Roles />} /></Route>
            <Route element={<RequireAuth need={[P.AUDIT_READ]} />}><Route path="/admin/audit" element={<AuditLog />} /></Route>
          </Route>
        </Route>
        <Route path="/forbidden" element={<Forbidden />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      <Toaster richColors position="top-right" />
    </BrowserRouter>
  );
}
