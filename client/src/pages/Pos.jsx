import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Banknote, Bike, Coffee, FileText, Lock, Package, RefreshCw, Store, Unlock, UtensilsCrossed, Wifi, WifiOff } from 'lucide-react';
import { ORDER_TYPE_LABELS, PERMISSIONS as P } from '@rms/shared';
import { floorApi, invoicesApi, openBlob, ordersApi, registerApi } from '@/services/api';
import { useBranch } from '@/features/branch/BranchContext';
import { useAuth } from '@/hooks/useAuth';
import { errorMessage } from '@/utils/errors';
import { money } from '@/utils/customerFormat';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import OrderBuilder from '@/features/staff/OrderBuilder';
import { useLive } from '@/features/staff/useLive';
import { since } from '@/features/staff/tableStyles';
import { PayDialog, PAY_TONE } from './Billing';
import { cn } from '@/lib/utils';

const TYPES = [['dine_in', 'Dine-in', UtensilsCrossed], ['takeaway', 'Takeaway', Package], ['counter', 'Counter', Coffee], ['delivery', 'Delivery', Bike]];
const EVENTS = ['order:created', 'order:updated', 'order:ready', 'order:served', 'order:cancelled', 'order:completed', 'payment:success', 'table:updated'];
const ORDER_TONE = { placed: 'neutral', confirmed: 'brand', preparing: 'brand', ready: 'green', served: 'green' };
const due = (o) => Math.max(0, o.totals.grandTotal - (o.totals.paid || 0));
const phoneOk = (v) => /^[+]?[\d\s-]{7,15}$/.test(v.trim());

/** Till status strip: whether the cashier's drawer is open and what it should hold right now. */
function RegisterBar({ reg, loading, canRegister }) {
  if (!canRegister) return null;
  if (loading) return <Skeleton className="h-12" />;
  return (
    <Card className={cn('flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm', !reg && 'border-amber-400 bg-amber-50 dark:bg-amber-900/10')}>
      {reg ? (
        <><span className="flex items-center gap-2"><Unlock className="h-4 w-4 text-green-600" aria-hidden /> <b>Till open</b> since {new Date(reg.openedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} · cash in drawer should be <b>{money(reg.summary.expectedCash)}</b></span>
          <Button asChild size="sm" variant="outline"><Link to="/pos/register">Pay in / out · Close till</Link></Button></>
      ) : (
        <><span className="flex items-center gap-2"><Lock className="h-4 w-4 text-amber-600" aria-hidden /> Your till is closed. Open it to start counting cash.</span>
          <Button asChild size="sm"><Link to="/pos/register">Open till</Link></Button></>
      )}
    </Card>
  );
}

function NewSale({ branch, can, onPlaced }) {
  const [type, setType] = useState('counter');
  const [tables, setTables] = useState([]);
  const [tableId, setTableId] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');

  useEffect(() => { floorApi.floor(branch._id).then((r) => setTables(r.tables.filter((t) => !t.mergedInto && t.status !== 'unavailable'))).catch(() => setTables([])); }, [branch._id]);

  const delivery = type === 'delivery';
  const phoneBad = phone && !phoneOk(phone);
  const ready = type === 'dine_in' ? !!tableId : delivery ? name.trim() && phoneOk(phone) && address.trim().length >= 5 : !phoneBad;
  const hint = type === 'dine_in' ? 'Choose a table first.' : delivery ? 'Name, a valid phone and the address are needed for delivery.' : 'Enter a valid phone number or clear it.';
  const extra = {
    type,
    ...(type === 'dine_in' && { tableId }),
    customerName: name.trim() || undefined, customerPhone: phone.trim() || undefined,
    ...(delivery && { deliveryAddress: address.trim() }),
  };
  const details = (
    <div className="space-y-2">
      <div role="radiogroup" aria-label="Order type" className="grid grid-cols-4 gap-1">
        {TYPES.map(([k, label, Icon]) => (
          <button key={k} role="radio" aria-checked={type === k} onClick={() => setType(k)} className={cn('flex flex-col items-center gap-0.5 rounded-lg border px-1 py-1.5 text-[11px] font-medium', type === k ? 'border-brand-500 bg-brand-500/10 text-brand-700 dark:text-brand-400' : 'border-neutral-300 dark:border-neutral-700')}><Icon className="h-4 w-4" aria-hidden />{label}</button>
        ))}
      </div>
      {type === 'dine_in' && (
        <Field label="Table" htmlFor="pos-table"><Select id="pos-table" value={tableId} onChange={(e) => setTableId(e.target.value)}><option value="">Choose a table…</option>
          {tables.map((t) => <option key={t._id} value={t._id}>Table {t.number}{t.session ? ` · in use (${money(t.session.due)} due)` : ''}</option>)}</Select></Field>
      )}
      <div className="grid grid-cols-2 gap-2">
        <Field label={delivery ? 'Customer name' : 'Name (optional)'} htmlFor="pos-name"><Input id="pos-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={delivery ? 'Phone' : 'Phone (optional)'} htmlFor="pos-phone" error={phoneBad ? 'Invalid phone' : null}><Input id="pos-phone" inputMode="tel" value={phone} maxLength={15} onChange={(e) => setPhone(e.target.value)} /></Field>
      </div>
      {delivery && <Field label="Delivery address" htmlFor="pos-addr"><Input id="pos-addr" value={address} maxLength={300} onChange={(e) => setAddress(e.target.value)} /></Field>}
    </div>
  );
  return <OrderBuilder key={branch._id} branchId={branch._id} extra={extra} ready={!!ready} notReadyHint={hint} details={details} placeLabel={type === 'dine_in' ? 'Send to kitchen' : 'Place order'} allowDiscount={can(P.DISCOUNTS_APPLY)} allowLoyalty={can(P.CUSTOMERS_READ)} allowTip onPlaced={(o) => onPlaced(o, type)} />;
}

function OpenOrders({ branch, can, onCharge }) {
  const [orders, setOrders] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState('');
  const [tick, setTick] = useState(0);
  const load = useCallback(async () => {
    try { const r = await ordersApi.list({ branch: branch._id, type: 'takeaway,counter,delivery', status: 'placed,confirmed,preparing,ready,served', limit: 50 }); setOrders(r.data); setError(null); } catch (e) { setError(errorMessage(e)); }
  }, [branch._id]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);
  const connection = useLive({ events: EVENTS, refresh: load });

  const step = async (o, status) => { setBusy(o._id); try { await ordersApi.setStatus(o._id, status); load(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(''); } };
  const receipt = async (o) => {
    try {
      let id = o.invoice;
      if (!id) id = (await invoicesApi.create([o._id]))._id;
      await openBlob(invoicesApi.pdfPath(id), { format: localStorage.getItem('rms-receipt-width') || '80mm' });
      load();
    } catch (e) { toast.error(errorMessage(e)); }
  };
  void tick;
  if (error && !orders) return <ErrorState message={error} onRetry={load} />;
  if (!orders) return <Skeleton className="h-40" />;
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between"><p className="text-sm text-neutral-500">Takeaway, counter and delivery orders still being prepared, handed over or paid.</p>
        <span className="flex items-center gap-2 text-xs">{connection === 'live' ? <Wifi className="h-4 w-4 text-green-600" /> : <WifiOff className="h-4 w-4 text-amber-600" />}<Button variant="outline" size="sm" onClick={load}><RefreshCw className="h-4 w-4" /> Refresh</Button></span></div>
      {!orders.length ? <Card><EmptyState icon={Store} title="No open orders" description="Orders you place for takeaway, counter or delivery appear here until they are handed over and paid." /></Card> : (
        <div className="grid gap-3 md:grid-cols-2">
          {orders.map((o) => (
            <Card key={o._id} className="space-y-2 p-4">
              <div className="flex items-start justify-between"><div><p className="font-bold">{ORDER_TYPE_LABELS[o.type]} · #{o.orderNo}</p><p className="text-xs text-neutral-500">{o.customerName || 'Walk-in'}{o.customerPhone ? ` · ${o.customerPhone}` : ''} · {since(o.createdAt, Date.now())} ago</p></div>
                <div className="flex flex-col items-end gap-1"><Badge tone={ORDER_TONE[o.status]}>{o.status}</Badge><Badge tone={PAY_TONE[o.paymentStatus]}>{o.paymentStatus.replace('_', ' ')}</Badge></div></div>
              <p className="text-sm text-neutral-600 dark:text-neutral-300">{o.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}</p>
              {o.deliveryAddress && <p className="text-xs text-neutral-500">📍 {o.deliveryAddress}</p>}
              <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 dark:border-neutral-800">
                <b>{money(o.totals.grandTotal)}{due(o) > 0 && due(o) < o.totals.grandTotal && <span className="ml-1 text-xs font-normal text-neutral-500">({money(due(o))} due)</span>}</b>
                <div className="flex flex-wrap gap-2">
                  {can(P.PAYMENTS_TAKE) && due(o) > 0 && <Button size="sm" onClick={() => onCharge(o)}><Banknote className="h-4 w-4" /> Charge</Button>}
                  {o.status === 'ready' && can(P.SERVE_ORDERS) && <Button size="sm" variant="outline" loading={busy === o._id} onClick={() => step(o, 'served')}>{o.type === 'delivery' ? 'Out for delivery' : 'Hand over'}</Button>}
                  {o.status === 'served' && due(o) === 0 && <Button size="sm" variant="outline" loading={busy === o._id} onClick={() => step(o, 'completed')}>Complete</Button>}
                  {due(o) === 0 && <Button size="sm" variant="ghost" onClick={() => receipt(o)}><FileText className="h-4 w-4" /> Receipt</Button>}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Pos() {
  const { branch } = useBranch();
  const { can } = useAuth();
  const [tab, setTab] = useState('sale');
  const [reg, setReg] = useState(undefined);
  const [paying, setPaying] = useState(null);
  const [asked, setAsked] = useState(null);
  const [version, setVersion] = useState(0);
  const canRegister = can(P.REGISTER_MANAGE);

  const loadReg = useCallback(async () => {
    if (!branch || !canRegister) return;
    try { setReg(await registerApi.current(branch._id)); } catch { setReg(null); }
  }, [branch, canRegister]);
  useEffect(() => { loadReg(); }, [loadReg]);

  if (!branch) return <Skeleton className="h-64" />;

  // After an order is placed: counter and takeaway sales are normally paid on the spot; dine-in orders are paid later.
  const placed = (order, type) => {
    if (type === 'dine_in') { toast.info(`#${order.orderNo} is with the kitchen. Take payment from Billing when the guests are ready.`); return true; }
    if (can(P.PAYMENTS_TAKE)) setPaying({ key: order._id, label: `${ORDER_TYPE_LABELS[type]} #${order.orderNo}`, orders: [order] });
    setVersion((v) => v + 1);
    return true;
  };
  const afterPay = async (r) => {
    await loadReg();
    const o = paying?.orders[0];
    if (!o) return;
    try {
      const fresh = await ordersApi.get(o._id);
      if (due(fresh) > 0) { setAsked(null); setPaying({ ...paying, orders: [fresh] }); toast.info(`${money(due(fresh))} still to collect`); }
      else {
        setPaying(null); setVersion((v) => v + 1);
        const invId = r.invoiceIds?.[0] || fresh.invoice;
        setAsked(invId ? { invoice: invId, orderNo: fresh.orderNo } : null);
      }
    } catch { setPaying(null); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><h1 className="text-2xl font-bold">Point of sale</h1><p className="text-sm text-neutral-500">{branch.name} · prices, GST and discounts are calculated on the server</p></div>
        <div role="tablist" className="inline-flex rounded-lg border p-0.5 text-sm dark:border-neutral-700">
          {[['sale', 'New sale'], ['open', 'Open orders']].map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('rounded-md px-4 py-1.5', tab === k ? 'bg-brand-500 text-white' : '')}>{l}</button>)}
        </div></div>
      <RegisterBar reg={reg} loading={reg === undefined && canRegister} canRegister={canRegister} />
      {tab === 'sale' ? <NewSale branch={branch} can={can} onPlaced={placed} /> : <OpenOrders key={version} branch={branch} can={can} onCharge={(o) => setPaying({ key: o._id, label: `${ORDER_TYPE_LABELS[o.type]} #${o.orderNo}`, orders: [o] })} />}
      <PayDialog group={paying} onClose={() => setPaying(null)} onDone={afterPay} />
      <Dialog open={!!asked} onClose={() => setAsked(null)} title="Paid in full"
        footer={<><Button variant="outline" onClick={() => setAsked(null)}>Done</Button><Button onClick={async () => { try { await openBlob(invoicesApi.pdfPath(asked.invoice), { format: localStorage.getItem('rms-receipt-width') || '80mm' }); } catch (e) { toast.error(errorMessage(e)); } setAsked(null); }}><FileText className="h-4 w-4" /> Print receipt</Button></>}>
        <p className="text-sm">Order #{asked?.orderNo} is paid. Print the receipt for the customer?</p>
      </Dialog>
    </div>
  );
}
