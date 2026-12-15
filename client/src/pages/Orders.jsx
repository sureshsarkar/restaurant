import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ClipboardList, RefreshCw } from 'lucide-react';
import { PERMISSIONS as P } from '@rms/shared';
import { ordersApi } from '@/services/api';
import { useBranch } from '@/features/branch/BranchContext';
import { useAuth } from '@/hooks/useAuth';
import { errorMessage } from '@/utils/errors';
import { money } from '@/utils/customerFormat';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';

const TONE = { placed: 'neutral', confirmed: 'brand', preparing: 'brand', ready: 'green', served: 'green', completed: 'green', cancelled: 'red' };
// Next action per status, with the permission needed to perform it (the server enforces the same rule).
const NEXT = {
  placed: [['confirmed', 'Accept', [P.ORDERS_UPDATE, P.KITCHEN_UPDATE]]],
  confirmed: [['preparing', 'Start preparing', [P.KITCHEN_UPDATE]]],
  preparing: [['ready', 'Mark ready', [P.KITCHEN_UPDATE]]],
  ready: [['served', 'Mark served', [P.SERVE_ORDERS]]],
  served: [['completed', 'Complete', [P.ORDERS_UPDATE]]],
};
const CANCELLABLE = ['placed', 'confirmed', 'preparing', 'ready'];
const FILTERS = [['', 'All'], ['placed', 'New'], ['confirmed,preparing', 'In kitchen'], ['ready', 'Ready'], ['served', 'Served'], ['completed', 'Completed'], ['cancelled', 'Cancelled']];

const ago = (d) => { const m = Math.max(0, Math.floor((Date.now() - new Date(d)) / 60000)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.floor(m / 60)}h ${m % 60}m ago`; };

function CancelDialog({ order, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try { await ordersApi.setStatus(order._id, 'cancelled', reason.trim()); toast.success('Order cancelled'); onDone(); onClose(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open={!!order} onClose={onClose} title={`Cancel order #${order?.orderNo}`}
      footer={<><Button variant="outline" onClick={onClose}>Keep order</Button><Button variant="danger" loading={busy} disabled={reason.trim().length < 3} onClick={submit}>Cancel order</Button></>}>
      <Field label="Reason (required)" htmlFor="reason"><Input id="reason" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Item unavailable, customer left" autoFocus /></Field>
      <p className="mt-2 text-xs text-neutral-500">The kitchen tickets are cancelled and any coupon used is given back.</p>
    </Dialog>
  );
}

export default function Orders() {
  const { branch } = useBranch();
  const { can } = useAuth();
  const [status, setStatus] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [cancelling, setCancelling] = useState(null);

  const load = useCallback(async () => {
    if (!branch) return;
    try { const r = await ordersApi.list({ branch: branch._id, status: status || undefined, limit: 50 }); setData(r); setError(null); } catch (e) { setError(errorMessage(e)); }
  }, [branch, status]);

  useEffect(() => { setData(null); load(); }, [load]);
  useEffect(() => { const t = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 10000); return () => clearInterval(t); }, [load]);

  const advance = async (o, to) => {
    setBusyId(o._id);
    try { await ordersApi.setStatus(o._id, to); await load(); } catch (e) { toast.error(errorMessage(e)); load(); } finally { setBusyId(null); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h1 className="text-xl font-bold">Orders</h1><p className="text-sm text-neutral-500">{branch?.name} · refreshes every 10 seconds. The live view for the kitchen is “Kitchen display”.</p></div>
        <Button variant="outline" onClick={load}><RefreshCw size={16} />Refresh</Button>
      </div>
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter by status">
        {FILTERS.map(([v, label]) => (
          <button key={v} role="tab" aria-selected={status === v} onClick={() => setStatus(v)} className={`rounded-full px-3 py-1 text-sm ${status === v ? 'bg-brand-500 text-white' : 'bg-neutral-100 dark:bg-neutral-800'}`}>{label}</button>
        ))}
      </div>
      {error && !data && <ErrorState message={error} onRetry={load} />}
      {!data && !error && <div className="grid gap-3 md:grid-cols-2">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-40" />)}</div>}
      {data?.data.length === 0 && <EmptyState icon={ClipboardList} title="No orders here" description="New orders from table QR codes appear in this list." />}
      <div className="grid gap-3 lg:grid-cols-2">
        {data?.data.map((o) => {
          const actions = (NEXT[o.status] || []).filter(([, , need]) => need.some(can));
          const canCancel = CANCELLABLE.includes(o.status) && can(P.ORDERS_CANCEL);
          return (
            <Card key={o._id} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div><p className="font-semibold">#{o.orderNo} <span className="font-normal text-neutral-500">· Table {o.table?.number ?? '—'}</span></p><p className="text-xs text-neutral-500">{ago(o.createdAt)}{o.customerName ? ` · ${o.customerName}` : ''}</p></div>
                <div className="flex flex-col items-end gap-1"><Badge tone={TONE[o.status]}>{o.status}</Badge><Badge tone={{ paid: 'green', partial: 'brand', failed: 'red', refunded: 'red', partially_refunded: 'brand' }[o.paymentStatus] || 'neutral'}>{o.paymentStatus.replace('_', ' ')}</Badge></div>
              </div>
              <ul className="mt-3 space-y-0.5 text-sm">
                {o.items.map((i) => <li key={i._id}>{i.quantity} × {i.name}{i.size ? ` (${i.size})` : ''}{i.addOns.length ? ` + ${i.addOns.join(', ')}` : ''}{i.notes && <span className="italic text-neutral-500"> — “{i.notes}”</span>}</li>)}
              </ul>
              {o.specialInstructions && <p className="mt-2 rounded bg-amber-50 p-2 text-xs text-amber-800 dark:bg-amber-900/20 dark:text-amber-300">Note: {o.specialInstructions}</p>}
              {o.cancelReason && <p className="mt-2 text-xs text-red-600">Cancelled: {o.cancelReason}</p>}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold tabular-nums">{money(o.totals.grandTotal)}{o.coupon?.code && <span className="ml-2 text-xs font-normal text-green-700">({o.coupon.code})</span>}</p>
                <div className="flex gap-2">
                  {canCancel && <Button size="sm" variant="outline" onClick={() => setCancelling(o)}>Cancel</Button>}
                  {actions.map(([to, label]) => <Button key={to} size="sm" loading={busyId === o._id} disabled={to === 'completed' && !['paid', 'partially_refunded'].includes(o.paymentStatus)} onClick={() => advance(o, to)}>{label}</Button>)}
                </div>
              </div>
              {o.status === 'served' && !['paid', 'partially_refunded'].includes(o.paymentStatus) && can(P.ORDERS_UPDATE) && <p className="mt-2 text-xs text-neutral-500">Take payment in Billing to complete this order.</p>}
              {o.paymentMode === 'prepaid' && o.status === 'placed' && o.paymentStatus !== 'paid' && <p className="mt-2 text-xs text-neutral-500">Waiting for the customer’s online payment — it goes to the kitchen once payment is verified.</p>}
            </Card>
          );
        })}
      </div>
      {data?.meta && data.meta.total > data.data.length && <p className="text-center text-xs text-neutral-500">Showing latest {data.data.length} of {data.meta.total}</p>}
      <CancelDialog order={cancelling} onClose={() => setCancelling(null)} onDone={load} />
    </div>
  );
}
