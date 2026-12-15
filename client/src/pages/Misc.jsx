import { Link } from 'react-router-dom';
import { Construction, CheckCircle2, Circle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, EmptyState } from '@/components/ui/card';
import { useAuth } from '@/hooks/useAuth';
import { PERMISSIONS as P } from '@rms/shared';
import Dashboard from './Dashboard';

const PHASES = [
  ['1', 'Setup, database schemas, authentication & RBAC, staff accounts', true],
  ['2', 'Restaurant, menu, tables & QR codes', true],
  ['3', 'Customer ordering, cart & checkout', true],
  ['4', 'Kitchen display & voice alerts', true],
  ['5', 'Razorpay, billing & invoices', true],
  ['6', 'Waiter dashboard, POS & floor plan', true],
  ['7', 'Inventory, employees, customers, reservations', true],
  ['8', 'Analytics & multi-branch', true],
  ['9', 'Hardening, tests & deployment', false],
];

export function AdminHome() {
  const { user, can } = useAuth();
  if (can(P.ANALYTICS_READ)) return <Dashboard />;
  return (
    <div className="space-y-5">
      <div><h1 className="text-2xl font-bold">Welcome, {user.name.split(' ')[0]}</h1><p className="text-sm text-neutral-500">Here is where the build stands.</p></div>
      <Card>
        <CardHeader><CardTitle>Build progress</CardTitle></CardHeader>
        <CardContent className="space-y-2">
          {PHASES.map(([n, label, done]) => (
            <div key={n} className="flex items-center gap-3 text-sm">
              {done ? <CheckCircle2 className="h-5 w-5 text-green-600" aria-label="Done" /> : <Circle className="h-5 w-5 text-neutral-300" aria-label="Not started" />}
              <span className={done ? 'font-medium' : 'text-neutral-500'}>Phase {n}: {label}</span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

export function ComingSoon({ title, phase }) {
  return (
    <Card><EmptyState icon={Construction} title={`${title} - coming in Phase ${phase}`} description="Your account and role are set up and working. This workspace is built in a later phase of the roadmap." /></Card>
  );
}

export function Forbidden() {
  return (
    <div className="grid min-h-[60vh] place-items-center">
      <EmptyState title="403 - Not allowed" description="Your role does not have access to this page." action={<Button asChild variant="outline"><Link to="/">Go home</Link></Button>} />
    </div>
  );
}

export function NotFound() {
  return (
    <div className="grid min-h-[60vh] place-items-center">
      <EmptyState title="Page not found" description="The page you are looking for does not exist." action={<Button asChild variant="outline"><Link to="/">Go home</Link></Button>} />
    </div>
  );
}
