import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Bell, BellOff, BellRing, CheckCircle2, ConciergeBell, History, LayoutGrid, Plus, RefreshCw, Utensils, Wifi, WifiOff } from 'lucide-react';
import { PERMISSIONS as P, ORDER_TYPE_LABELS } from '@rms/shared';
import { ordersApi, waiterApi } from '@/services/api';
import { useBranch } from '@/features/branch/BranchContext';
import { useAuth } from '@/hooks/useAuth';
import { errorMessage } from '@/utils/errors';
import { money } from '@/utils/customerFormat';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Sheet } from '@/components/ui/dialog';
import { beep, useLive } from '@/features/staff/useLive';
import { REQUEST_LABEL, StatusLegend, since } from '@/features/staff/tableStyles';
import TableSheet, { PickTables, TableTile } from '@/features/staff/TableSheet';
import OrderBuilder from '@/features/staff/OrderBuilder';
import { cn } from '@/lib/utils';

const EVENTS = ['table:updated', 'order:created', 'order:updated', 'order:ready', 'order:served', 'order:cancelled', 'order:completed', 'payment:success', 'waiter:requested', 'bill:requested', 'request:updated'];
const SOUND_KEY = 'rms-waiter-alerts';

/** Mobile-first screen for the person on the floor: their tables, food to carry out, and what guests are asking for. */
export default function Waiter() {
  const { branch } = useBranch();
  const { user, can } = useAuth();
  const [scope, setScope] = useState('mine');
  const [tab, setTab] = useState('tables');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [open, setOpen] = useState(null);
  const [newOrder, setNewOrder] = useState(null); // null | 'pick' | table
  const [serving, setServing] = useState('');
  const [history, setHistory] = useState(null);
  const [alerts, setAlerts] = useState(() => localStorage.getItem(SOUND_KEY) === 'on');
  const [, setTick] = useState(0);
  const dataRef = useRef(null);
  dataRef.current = data;

  const load = useCallback(async () => {
    if (!branch) return;
    try { setData(await waiterApi.overview(branch._id, scope)); setError(null); } catch (e) { setError(errorMessage(e)); }
  }, [branch, scope]);
  useEffect(() => { setData(null); load(); }, [load]);
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);
  useEffect(() => {
    if (tab !== 'history' || !branch) return;
    waiterApi.history(branch._id).then(setHistory).catch((e) => { setHistory(null); toast.error(errorMessage(e)); });
  }, [tab, branch, data?.counts?.ready]);

  // Attention: a beep, a toast and (when the app is in the background) a browser notification.
  const onEvent = useCallback((name, e) => {
    if (!alerts) return;
    const tables = dataRef.current?.tables || [];
    const tbl = tables.find((t) => String(t._id) === String(e?.table));
    const mineOrFree = !tbl || !tbl.assignedWaiter || String(tbl.assignedWaiter._id) === String(user._id);
    let msg;
    if (name === 'order:ready' && mineOrFree) msg = `Food ready${tbl ? ` - Table ${tbl.number}` : ` - #${e.orderNo}`}`;
    else if (name === 'waiter:requested' && (() => { const t = tables.find((x) => x.number === e.tableNumber); return !t || !t.assignedWaiter || String(t.assignedWaiter._id) === String(user._id); })()) msg = `${REQUEST_LABEL[e.kind] || 'Request'} - Table ${e.tableNumber}${e.reminded ? ' (again)' : ''}`;
    else if (name === 'bill:requested' && can(P.TABLES_OPERATE)) msg = `Bill requested - Table ${e.tableNumber}`;
    if (!msg) return;
    beep(name === 'order:ready' ? 'info' : 'urgent');
    toast.info(msg, { duration: 8000 });
    if (document.visibilityState === 'hidden' && 'Notification' in window && Notification.permission === 'granted') new Notification(msg, { tag: `${name}:${e.requestId || e.orderId || ''}` }); // eslint-disable-line no-new
  }, [alerts, user._id, can]);
  const connection = useLive({ events: EVENTS, refresh: load, onEvent, enabled: !!branch });

  const toggleAlerts = async () => {
    const on = !alerts;
    setAlerts(on); localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
    if (on) { beep(); if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {}); }
  };

  const markServed = async (o) => {
    setServing(o._id);
    try { await ordersApi.setStatus(o._id, 'served'); toast.success(`#${o.orderNo} served`); load(); } catch (e) { toast.error(errorMessage(e)); } finally { setServing(''); }
  };
  const ack = async (r, status) => { try { await waiterApi.setRequest(r._id, status); load(); } catch (e) { toast.error(errorMessage(e)); } };

  const offset = data ? data.serverNow - Date.now() : 0;
  const now = Date.now() + offset;
  const tables = data?.tables || [];
  const sorted = useMemo(() => [...tables].sort((a, b) => (b.requests.length - a.requests.length) || ((b.session?.ready || 0) - (a.session?.ready || 0)) || (Number(!!b.session) - Number(!!a.session)) || a.number - b.number), [tables]);
  const freeForOrder = tables.filter((t) => !t.mergedInto && t.status !== 'unavailable');

  if (error && !data) return <ErrorState message={error} onRetry={load} />;
  const TABS = [['tables', 'Tables', LayoutGrid, tables.length], ['ready', 'Ready', Utensils, data?.counts.ready], ['requests', 'Requests', BellRing, data?.counts.requests], ['history', 'History', History]];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h1 className="flex items-center gap-2 text-2xl font-bold"><ConciergeBell className="h-6 w-6 text-brand-500" aria-hidden /> {user.name.split(' ')[0]}'s floor</h1><p className="text-sm text-neutral-500">{branch?.name} · {data?.counts.mine ?? 0} of your tables</p></div>
        <div className="flex items-center gap-2">
          <span className={cn('flex items-center gap-1 text-xs', connection === 'live' ? 'text-green-600' : 'text-amber-600')}>{connection === 'live' ? <Wifi className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}{connection === 'live' ? 'Live' : 'Reconnecting…'}</span>
          <Button variant={alerts ? 'default' : 'outline'} size="sm" onClick={toggleAlerts} aria-pressed={alerts}>{alerts ? <Bell className="h-4 w-4" /> : <BellOff className="h-4 w-4" />} {alerts ? 'Alerts on' : 'Enable alerts'}</Button>
          <Button variant="outline" size="icon" aria-label="Refresh" onClick={load}><RefreshCw className="h-4 w-4" /></Button>
        </div>
      </div>

      <div role="tablist" className="grid grid-cols-4 gap-1 rounded-xl bg-neutral-100 p-1 dark:bg-neutral-800">
        {TABS.map(([k, label, Icon, n]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('relative flex flex-col items-center gap-0.5 rounded-lg py-2 text-xs font-medium', tab === k ? 'bg-white shadow dark:bg-charcoal-900' : 'text-neutral-500')}>
            <Icon className="h-4 w-4" aria-hidden />{label}
            {n > 0 && (k === 'ready' || k === 'requests') && <span className="absolute right-2 top-1 grid h-5 min-w-5 place-items-center rounded-full bg-red-500 px-1 text-[11px] text-white">{n}</span>}
          </button>
        ))}
      </div>

      {tab === 'tables' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div role="group" aria-label="Which tables" className="inline-flex rounded-lg border p-0.5 text-sm dark:border-neutral-700">
              {[['mine', 'My tables'], ['all', 'All tables']].map(([k, l]) => <button key={k} aria-pressed={scope === k} onClick={() => setScope(k)} className={cn('rounded-md px-3 py-1', scope === k ? 'bg-brand-500 text-white' : '')}>{l}</button>)}
            </div>
            {can(P.ORDERS_CREATE) && <Button onClick={() => setNewOrder('pick')}><Plus className="h-4 w-4" /> New order</Button>}
          </div>
          <StatusLegend />
          {!data ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{[...Array(6)].map((_, i) => <Skeleton key={i} className="h-28" />)}</div>
            : !sorted.length ? <Card><EmptyState icon={LayoutGrid} title="No tables to show" description={scope === 'mine' ? 'Tables assigned to you, and tables nobody has claimed that need attention, appear here. Open "All tables" to claim one.' : 'No tables in this branch yet.'} action={scope === 'mine' ? <Button variant="outline" onClick={() => setScope('all')}>Show all tables</Button> : null} /></Card>
              : <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">{sorted.map((t) => <TableTile key={t._id} t={t} now={now} mineId={user._id} onClick={setOpen} />)}</div>}
        </>
      )}

      {tab === 'ready' && (
        !data ? <Skeleton className="h-32" /> : !data.ready.length ? <Card><EmptyState icon={CheckCircle2} title="Nothing waiting" description="When the kitchen marks an order ready it shows up here with an alert." /></Card> : (
          <ul className="space-y-3">
            {data.ready.map((o) => (
              <li key={o._id}><Card className="space-y-2 border-green-500/40 p-4">
                <div className="flex items-center justify-between"><p className="text-lg font-bold">{o.tableNumber ? `Table ${o.tableNumber}` : ORDER_TYPE_LABELS[o.type] || 'Order'}<span className="ml-2 text-sm font-normal text-neutral-500">#{o.orderNo}</span></p><Badge tone="green">ready {since(o.readyAt, now)}</Badge></div>
                <ul className="text-sm">{o.items.map((i) => <li key={i._id}>{i.quantity}× {i.name}{i.size ? ` (${i.size})` : ''}{i.addOns?.length ? ` + ${i.addOns.join(', ')}` : ''}</li>)}</ul>
                {can(P.SERVE_ORDERS) && <Button className="w-full" size="lg" loading={serving === o._id} onClick={() => markServed(o)}><CheckCircle2 className="h-5 w-5" /> Mark served</Button>}
              </Card></li>
            ))}
          </ul>
        )
      )}

      {tab === 'requests' && (
        !data ? <Skeleton className="h-32" /> : !data.requests.length ? <Card><EmptyState icon={BellRing} title="No requests" description="Guests' calls for a waiter, water, the bill or help appear here instantly." /></Card> : (
          <ul className="space-y-3">
            {data.requests.map((r) => (
              <li key={r._id}><Card className={cn('flex items-center justify-between gap-3 p-4', r.status === 'open' && 'border-amber-400')}>
                <div><p className="font-semibold">Table {r.tableNumber} · {REQUEST_LABEL[r.kind]}{r.reminders > 0 && <Badge tone="red" className="ml-2">asked again</Badge>}</p><p className="text-xs text-neutral-500">{since(r.createdAt, now)} ago{r.status === 'acknowledged' ? ` · ${r.acknowledgedBy || 'someone'} is on it` : ''}</p></div>
                <div className="flex gap-2">
                  {r.status === 'open' && <Button variant="outline" size="sm" onClick={() => ack(r, 'acknowledged')}>On my way</Button>}
                  <Button size="sm" onClick={() => ack(r, 'done')}>Done</Button>
                </div>
              </Card></li>
            ))}
          </ul>
        )
      )}

      {tab === 'history' && (
        !history ? <Skeleton className="h-32" /> : (
          <div className="space-y-3">
            <div className="grid grid-cols-3 gap-3 text-center">
              <Card className="p-3"><p className="text-2xl font-bold">{history.served}</p><p className="text-xs text-neutral-500">Orders served</p></Card>
              <Card className="p-3"><p className="text-2xl font-bold">{history.tablesServed}</p><p className="text-xs text-neutral-500">Tables</p></Card>
              <Card className="p-3"><p className="text-2xl font-bold">{history.avgWaitMin ?? '–'}</p><p className="text-xs text-neutral-500">Avg. min food waited</p></Card>
            </div>
            {!history.orders.length ? <Card><EmptyState icon={History} title="Nothing served yet today" /></Card> : (
              <Card className="divide-y dark:divide-neutral-800">
                {history.orders.map((o) => <div key={o._id} className="flex items-center justify-between px-4 py-2.5 text-sm"><span>{o.tableNumber ? `Table ${o.tableNumber}` : ORDER_TYPE_LABELS[o.type]} · #{o.orderNo}</span><span className="text-neutral-500">{new Date(o.servedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}{o.waitedMin != null ? ` · waited ${o.waitedMin} min` : ''} · {money(o.total)}</span></div>)}
              </Card>
            )}
          </div>
        )
      )}

      {open && <TableSheet table={open} tables={tables} branchId={branch._id} now={now} onClose={() => setOpen(null)} onChanged={load} />}
      {newOrder === 'pick' && <PickTables title="Which table?" tables={freeForOrder} onClose={() => setNewOrder(null)} confirmLabel="Take order" onPick={([id]) => setNewOrder(freeForOrder.find((t) => t._id === id))} />}
      <Sheet open={!!newOrder && newOrder !== 'pick'} onClose={() => setNewOrder(null)} title={`Order for table ${newOrder?.number ?? ''}`} subtitle="Goes straight to the kitchen">
        {newOrder && newOrder !== 'pick' && <OrderBuilder branchId={branch._id} extra={{ type: 'dine_in', tableId: newOrder._id }} placeLabel="Send to kitchen" onPlaced={() => { setNewOrder(null); load(); }} allowDiscount={can(P.DISCOUNTS_APPLY)} />}
      </Sheet>
    </div>
  );
}
