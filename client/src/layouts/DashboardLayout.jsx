import { useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import { LayoutDashboard, Store, Settings as SettingsIcon, LayoutGrid, BookOpen, Users, ShieldCheck, ScrollText, UserCircle, Menu, X, Moon, Sun, LogOut, ChefHat, ClipboardList, Tag, ConciergeBell, CreditCard, Landmark, Map, UtensilsCrossed, Wallet, Banknote, FileText, Boxes, Contact, CalendarClock, Heart, Receipt, BarChart3 } from 'lucide-react';
import { PERMISSIONS as P, ROLE_LABELS, ROLES } from '@rms/shared';
import { useAuth } from '@/hooks/useAuth';
import { useTheme } from '@/hooks/useTheme';
import { logout } from '@/features/auth/authSlice';
import { Button } from '@/components/ui/button';
import { useBranch } from '@/features/branch/BranchContext';
import NotificationBell from '@/features/staff/NotificationBell';
import { cn } from '@/lib/utils';

const NAV = [
  { to: '/admin', label: 'Dashboard', icon: LayoutDashboard, end: true, need: [P.ANALYTICS_READ] },
  { to: '/admin/orders', label: 'Orders', icon: ClipboardList, need: [P.ORDERS_READ] },
  { to: '/admin/billing', label: 'Billing', icon: Banknote, need: [P.PAYMENTS_TAKE] },
  { to: '/admin/payments', label: 'Payments & refunds', icon: Wallet, need: [P.PAYMENTS_READ] },
  { to: '/admin/invoices', label: 'Invoices', icon: FileText, need: [P.INVOICES_READ] },
  { to: '/admin/menu', label: 'Menu', icon: BookOpen, need: [P.MENU_READ] },
  { to: '/admin/coupons', label: 'Offers & coupons', icon: Tag, need: [P.COUPONS_MANAGE] },
  { to: '/admin/floor', label: 'Floor plan', icon: Map, need: [P.TABLES_READ] },
  { to: '/admin/tables', label: 'Tables & QR', icon: LayoutGrid, need: [P.TABLES_MANAGE] },
  { to: '/admin/expenses', label: 'Expenses', icon: Receipt, need: [P.EXPENSES_MANAGE] },
  { to: '/admin/reports', label: 'Reports & exports', icon: BarChart3, need: [P.ANALYTICS_READ] },
  { to: '/admin/reservations', label: 'Reservations', icon: CalendarClock, need: [P.RESERVATIONS_MANAGE] },
  { to: '/admin/inventory', label: 'Inventory', icon: Boxes, need: [P.INVENTORY_READ] },
  { to: '/admin/customers', label: 'Customers & loyalty', icon: Heart, need: [P.CUSTOMERS_READ] },
  { to: '/admin/employees', label: 'Employees', icon: Contact, need: [P.EMPLOYEES_MANAGE] },
  { to: '/admin/staff', label: 'Staff accounts', icon: Users, need: [P.USERS_READ] },
  { to: '/admin/roles', label: 'Roles & permissions', icon: ShieldCheck, need: [P.ROLES_MANAGE] },
  { to: '/admin/settings', label: 'Settings', icon: SettingsIcon, need: [P.SETTINGS_MANAGE] },
  { to: '/admin/audit', label: 'Audit log', icon: ScrollText, need: [P.AUDIT_READ] },
  { to: '/kitchen', label: 'Kitchen display', icon: ChefHat, need: [P.KITCHEN_VIEW] },
  { to: '/waiter', label: 'Waiter', icon: ConciergeBell, need: [P.TABLES_OPERATE, P.ORDERS_CREATE], hideFor: [ROLES.CASHIER] },
  { to: '/pos', label: 'POS', icon: CreditCard, need: [P.ORDERS_CREATE, P.PAYMENTS_TAKE], end: true },
  { to: '/pos/register', label: 'Cash register', icon: Landmark, need: [P.REGISTER_MANAGE] },
  { to: '/profile', label: 'Profile & security', icon: UserCircle },
];

export default function DashboardLayout() {
  const [open, setOpen] = useState(false);
  const { user, can } = useAuth();
  const { toggle } = useTheme();
  const { activeBranches, branch, setBranchId } = useBranch();
  const dispatch = useDispatch();
  const navigate = useNavigate();

  const items = NAV.filter((n) => (!n.need || n.need.every(can)) && (!n.onlyRole || n.onlyRole === user.role) && !n.hideFor?.includes(user.role));

  const doLogout = async () => { await dispatch(logout()); navigate('/login'); };

  const sidebar = (
    <nav className="flex h-full flex-col gap-1 p-4" aria-label="Main">
      <div className="mb-6 flex items-center gap-2 px-2">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-brand-500 text-white"><UtensilsCrossed className="h-5 w-5" /></span>
        <span className="font-display text-lg font-bold">Smart Restaurant</span>
      </div>
      {items.map(({ to, label, icon: Icon, end }) => (
        <NavLink key={to} to={to} end={end} onClick={() => setOpen(false)}
          className={({ isActive }) => cn('flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
            isActive ? 'bg-brand-500/10 text-brand-600 dark:text-brand-400' : 'text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-800')}>
          <Icon className="h-4 w-4" aria-hidden /> {label}
        </NavLink>
      ))}
      <div className="mt-auto rounded-xl bg-neutral-100 p-3 text-sm dark:bg-neutral-800">
        <p className="truncate font-medium">{user.name}</p>
        <p className="text-xs text-neutral-500">{ROLE_LABELS[user.role]}</p>
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen lg:grid lg:grid-cols-[260px_1fr]">
      <aside className="hidden border-r border-neutral-200 bg-white lg:block dark:border-neutral-800 dark:bg-charcoal-900">{sidebar}</aside>

      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true">
          <div className="absolute inset-0 bg-black/50" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 bg-white shadow-xl dark:bg-charcoal-900">{sidebar}</aside>
        </div>
      )}

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-neutral-200 bg-white/80 px-4 backdrop-blur dark:border-neutral-800 dark:bg-charcoal-900/80">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setOpen((o) => !o)} aria-label="Toggle menu">
            {open ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </Button>
          <div className="ml-auto flex items-center gap-1">
            {activeBranches?.length > 1 && (
              <label className="mr-2 flex items-center gap-1 text-sm"><Store className="h-4 w-4 text-neutral-400" aria-hidden /><span className="sr-only">Branch</span>
                <select value={branch?._id || ''} onChange={(e) => setBranchId(e.target.value)} className="h-8 rounded-lg border border-neutral-300 bg-transparent px-2 text-sm dark:border-neutral-700">
                  {activeBranches.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}</select></label>
            )}
            {branch && <NotificationBell branchId={branch._id} />}
            <Button variant="ghost" size="icon" onClick={toggle} aria-label="Toggle dark mode">
              <Sun className="h-4 w-4 dark:hidden" /><Moon className="hidden h-4 w-4 dark:block" />
            </Button>
            <Button variant="ghost" size="sm" onClick={doLogout}><LogOut className="h-4 w-4" /> Sign out</Button>
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6"><Outlet /></main>
      </div>
    </div>
  );
}
