import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { ArrowRightLeft, BellRing, Banknote, Brush, CheckCircle2, Combine, Lock, Plus, Receipt, Split, UserCheck, UserMinus, Users } from 'lucide-react';
import { PERMISSIONS as P } from '@rms/shared';
import { floorApi, usersApi, waiterApi } from '@/services/api';
import { useAuth } from '@/hooks/useAuth';
import { errorMessage } from '@/utils/errors';
import { money } from '@/utils/customerFormat';
import { Button } from '@/components/ui/button';
import { Badge, Skeleton } from '@/components/ui/card';
import { Dialog, Sheet } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import OrderBuilder from './OrderBuilder';
import { REQUEST_LABEL, STATUS, since, statusLabel } from './tableStyles';

const Act = ({ icon: Icon, children, ...p }) => <Button variant="outline" className="justify-start" {...p}><Icon className="h-4 w-4" aria-hidden /> {children}</Button>;
const ORDER_TONE = { placed: 'neutral', confirmed: 'brand', preparing: 'brand', ready: 'green', served: 'green', completed: 'green' };
const PAY_TONE = { paid: 'green', partial: 'brand', refunded: 'neutral', partially_refunded: 'neutral', failed: 'red' };

/** One table on the floor: number, colour, who is at it, how long, what is owed, and what needs attention. */
export function TableTile({ t, now, onClick, mineId }) {
  const st = STATUS[t.status] || STATUS.available;
  const s = t.session;
  return (
    <button onClick={() => onClick(t)} aria-label={`Table ${t.number}, ${statusLabel(t)}${s ? `, ${s.orders} orders, ${money(s.due)} due` : ''}`}
      className={cn('relative flex min-h-[116px] flex-col justify-between rounded-xl border-2 p-3 text-left transition hover:shadow-md focus-visible:outline-2', st.tile, t.requests.length > 0 && 'ring-2 ring-amber-400')}>
      <div className="flex items-start justify-between">
        <span className="text-2xl font-extrabold leading-none">{t.number}</span>
        <span className={cn('flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide', st.text)}><span className={cn('h-2 w-2 rounded-full', st.dot)} aria-hidden />{t.mergedInto ? `Merged · T${t.mergedInto.number}` : statusLabel(t)}</span>
      </div>
      <div className="mt-2 space-y-0.5 text-xs">
        {s ? (
          <>
            <p className="flex justify-between"><span>{since(s.startedAt, now)}</span>{s.due > 0 ? <b>{money(s.due)} due</b> : s.orders > 0 ? <b className="text-green-700 dark:text-green-400">Paid</b> : <span>No orders</span>}</p>
            <p className="flex flex-wrap gap-1">
              {s.ready > 0 && <Badge tone="green">{s.ready} ready</Badge>}
              {t.requests.map((r) => <Badge key={r._id} tone="red"><BellRing className="mr-1 h-3 w-3" aria-hidden />{REQUEST_LABEL[r.kind]}</Badge>)}
            </p>
          </>
        ) : <p className="text-neutral-500">{t.mergedWith.length ? `Group of ${t.groupCapacity}` : `Seats ${t.capacity}`}{t.area ? ` · ${t.area}` : ''}</p>}
        {(t.assignedWaiter || s?.waiter) && <p className={cn('flex items-center gap-1 truncate text-neutral-500', String((t.assignedWaiter || s.waiter)._id) === String(mineId) && 'font-semibold text-brand-600')}><Users className="h-3 w-3" aria-hidden />{(t.assignedWaiter || s.waiter).name}</p>}
      </div>
    </button>
  );
}

export function PickTables({ title, tables, multiple, onClose, onPick, busy, confirmLabel }) {
  const [sel, setSel] = useState([]);
  const toggle = (id) => setSel((s) => (multiple ? (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]) : [id]));
  return (
    <Dialog open onClose={onClose} title={title}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button disabled={!sel.length} loading={busy} onClick={() => onPick(sel)}>{confirmLabel}</Button></>}>
      {!tables.length ? <p className="text-sm text-neutral-500">No suitable tables right now.</p> : (
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {tables.map((t) => (
            <button key={t._id} type="button" aria-pressed={sel.includes(t._id)} onClick={() => toggle(t._id)}
              className={cn('rounded-lg border-2 p-3 text-center', sel.includes(t._id) ? 'border-brand-500 bg-brand-500/10' : 'border-neutral-200 dark:border-neutral-700')}>
              <span className="block text-xl font-bold">{t.number}</span><span className="text-[11px] text-neutral-500">Seats {t.capacity}</span>
            </button>
          ))}
        </div>
      )}
    </Dialog>
  );
}

function CloseDialog({ table, onClose, onDone }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    try { const r = await floorApi.closeSession(table._id, note); toast.success(r.needsCleaning ? `Table ${table.number} closed - needs cleaning` : `Table ${table.number} is free again`); onDone(); onClose(); }
    catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title={`Close table ${table.number}`}
      footer={<><Button variant="outline" onClick={onClose}>Keep open</Button><Button loading={busy} onClick={submit}><Lock className="h-4 w-4" /> Close table</Button></>}>
      <p className="mb-3 text-sm text-neutral-600 dark:text-neutral-300">Use this when the guests have left and everything is served and paid. Served orders are marked completed and the guests' phones stop ordering.</p>
      <Field label="Note (optional)" htmlFor="close-note"><Input id="close-note" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} /></Field>
    </Dialog>
  );
}

function AssignDialog({ table, onClose, onDone }) {
  const [waiters, setWaiters] = useState(null);
  const [pick, setPick] = useState(table.assignedWaiter?._id || '');
  const [busy, setBusy] = useState(false);
  useEffect(() => { usersApi.list({ role: 'waiter', limit: 100 }).then((r) => setWaiters(r.data)).catch(() => setWaiters([])); }, []);
  const save = async () => {
    setBusy(true);
    try { await floorApi.assign(table._id, pick || null); toast.success(pick ? 'Waiter assigned' : 'Waiter removed'); onDone(); onClose(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title={`Waiter for table ${table.number}`}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
      {!waiters ? <Skeleton className="h-10" /> : (
        <Field label="Waiter" htmlFor="assign-w"><Select id="assign-w" value={pick} onChange={(e) => setPick(e.target.value)}><option value="">Nobody (shared)</option>{waiters.filter((w) => w.isActive !== false).map((w) => <option key={w._id} value={w._id}>{w.name}</option>)}</Select></Field>
      )}
    </Dialog>
  );
}

/**
 * Everything staff can do with one table, in one place: see its orders, add an order, ask for the bill, take payment,
 * transfer or merge it, claim it, and close it once the guests have paid and left. Used on the floor plan and the waiter screen.
 */
export default function TableSheet({ table, tables, branchId, now, onClose, onChanged }) {
  const { user, can } = useAuth();
  const [detail, setDetail] = useState(null);
  const [mode, setMode] = useState(null); // transfer | merge | close | assign | order
  const [busy, setBusy] = useState('');
  const t = tables.find((x) => x._id === table._id) || table;
  const s = t.session;
  const inGroup = t.mergedWith.length > 0 || !!t.mergedInto;

  const loadDetail = useCallback(() => floorApi.detail(t._id).then(setDetail).catch(() => setDetail({ orders: [] })), [t._id]);
  useEffect(() => { setDetail(null); loadDetail(); }, [loadDetail, s?.orders, s?.ready, t.status]);

  const free = useMemo(() => tables.filter((x) => x._id !== t._id && !x.mergedInto && !x.session && !x.mergedWith.length && x.status === 'available'), [tables, t._id]);
  const run = async (name, fn, okMsg) => {
    setBusy(name);
    try { await fn(); if (okMsg) toast.success(okMsg); onChanged(); loadDetail(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(''); }
  };
  const mineClaimed = String(t.assignedWaiter?._id || '') === String(user._id);
  const canOperate = can(P.TABLES_OPERATE);
  const canManage = can(P.TABLES_MANAGE);
  const canOrder = can(P.ORDERS_CREATE) && t.status !== 'unavailable' && !t.mergedInto;
  const owner = t.mergedInto ? tables.find((x) => x._id === t.mergedInto._id) || t : t;

  const done = () => { onChanged(); loadDetail(); };

  return (
    <>
      <Dialog open onClose={onClose} wide title={`Table ${t.number}${t.label ? ` · ${t.label}` : ''}`}>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className={cn('inline-flex items-center gap-1.5 rounded-full border-2 px-2.5 py-0.5 text-xs font-semibold', STATUS[t.status]?.tile, STATUS[t.status]?.text)}><span className={cn('h-2 w-2 rounded-full', STATUS[t.status]?.dot)} />{statusLabel(t)}</span>
            <span className="text-neutral-500">Seats {t.groupCapacity}{t.area ? ` · ${t.area}` : ''}</span>
            {s && <span className="text-neutral-500">· seated {since(s.startedAt, now)}</span>}
            {t.assignedWaiter && <Badge tone="brand"><Users className="mr-1 h-3 w-3" />{t.assignedWaiter.name}</Badge>}
            {t.mergedWith.length > 0 && <Badge>Merged with {t.mergedWith.map((m) => `T${m.number}`).join(', ')}</Badge>}
            {t.mergedInto && <Badge>Part of table {t.mergedInto.number}</Badge>}
          </div>

          {t.requests.length > 0 && (
            <ul className="space-y-2" aria-label="Customer requests">
              {t.requests.map((r) => (
                <li key={r._id} className="flex items-center justify-between rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm dark:border-amber-700 dark:bg-amber-900/20">
                  <span className="flex items-center gap-2"><BellRing className="h-4 w-4 text-amber-600" aria-hidden /><b>{r.label}</b>{r.status === 'acknowledged' && <Badge tone="green">On the way</Badge>}</span>
                  <span className="flex gap-1.5">
                    {r.status === 'open' && <Button size="sm" variant="outline" onClick={() => run(`r${r._id}`, () => waiterApi.setRequest(r._id, 'acknowledged'))}>On my way</Button>}
                    <Button size="sm" loading={busy === `r${r._id}`} onClick={() => run(`r${r._id}`, () => waiterApi.setRequest(r._id, 'done'), 'Done')}>Done</Button>
                  </span>
                </li>
              ))}
            </ul>
          )}

          {s && (
            <section aria-label="Orders">
              <div className="mb-1 flex items-center justify-between"><h3 className="text-sm font-semibold">Orders</h3><span className="text-sm"><b>{money(s.total)}</b> · paid {money(s.paid)} · <b className={s.due > 0 ? 'text-red-600' : 'text-green-600'}>{money(s.due)} due</b></span></div>
              {!detail ? <Skeleton className="h-16" /> : !detail.orders.length ? <p className="text-sm text-neutral-500">Nothing ordered yet.</p> : (
                <ul className="divide-y rounded-lg border dark:divide-neutral-800 dark:border-neutral-800">
                  {detail.orders.map((o) => (
                    <li key={o._id} className="flex items-center justify-between gap-2 px-3 py-2 text-sm">
                      <span>#{o.orderNo}</span>
                      <span className="flex items-center gap-1.5"><Badge tone={ORDER_TONE[o.status]}>{o.status}</Badge><Badge tone={PAY_TONE[o.paymentStatus]}>{o.paymentStatus}</Badge><b className="w-20 text-right">{money(o.totals.grandTotal)}</b></span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}

          <div className="grid gap-2 sm:grid-cols-2">
            {canOrder && <Act icon={Plus} onClick={() => setMode('order')}>{s ? 'Add an order' : 'Seat guests & take order'}</Act>}
            {s && canOperate && <Act icon={Receipt} loading={busy === 'bill'} disabled={!!s.billRequestedAt} onClick={() => run('bill', () => floorApi.requestBill(t._id), 'Cashier notified')}>{s.billRequestedAt ? 'Bill requested' : 'Request the bill'}</Act>}
            {s && can(P.PAYMENTS_TAKE) && <Button asChild variant="outline" className="justify-start"><Link to="/admin/billing"><Banknote className="h-4 w-4" aria-hidden /> Take payment</Link></Button>}
            {s && canOperate && !t.mergedInto && !t.mergedWith.length && <Act icon={ArrowRightLeft} onClick={() => setMode('transfer')}>Transfer to another table</Act>}
            {canOperate && !t.mergedInto && <Act icon={Combine} onClick={() => setMode('merge')}>Merge tables…</Act>}
            {canOperate && inGroup && <Act icon={Split} loading={busy === 'unmerge'} onClick={() => run('unmerge', () => floorApi.unmerge(t._id), 'Tables separated')}>Unmerge</Act>}
            {s && canOperate && <Act icon={Lock} onClick={() => setMode('close')}>Close table…</Act>}
            {canOperate && !s && !t.mergedInto && t.status === 'available' && <Act icon={Brush} loading={busy === 'clean'} onClick={() => run('clean', () => floorApi.cleaning(t._id, true), 'Marked as needing cleaning')}>Needs cleaning</Act>}
            {canOperate && !s && t.status === 'unavailable' && t.unavailableReason !== 'out_of_service' && <Act icon={CheckCircle2} loading={busy === 'clean'} onClick={() => run('clean', () => floorApi.cleaning(t._id, false), 'Table is ready')}>Mark as clean</Act>}
            {canOperate && !s && !t.mergedInto && t.status === 'available' && <Act icon={Lock} loading={busy === 'resv'} onClick={() => run('resv', () => floorApi.reserve(t._id, true), 'Table reserved')}>Hold for a reservation</Act>}
            {canOperate && !s && t.status === 'reserved' && <Act icon={CheckCircle2} loading={busy === 'resv'} onClick={() => run('resv', () => floorApi.reserve(t._id, false), 'Reservation released')}>Release reservation</Act>}
            {canManage && !t.mergedInto && <Act icon={UserCheck} onClick={() => setMode('assign')}>Assign a waiter…</Act>}
            {!canManage && canOperate && !t.mergedInto && user.role === 'waiter' && (!t.assignedWaiter || mineClaimed) && (
              mineClaimed
                ? <Act icon={UserMinus} loading={busy === 'claim'} onClick={() => run('claim', () => floorApi.assign(t._id, null), 'Table released')}>Release this table</Act>
                : <Act icon={UserCheck} loading={busy === 'claim'} onClick={() => run('claim', () => floorApi.assign(t._id, user._id), 'This table is yours')}>Take this table</Act>
            )}
          </div>
          {t.mergedInto && <p className="text-xs text-neutral-500">Orders for this table are taken on table {owner.number}, which leads the group.</p>}
        </div>
      </Dialog>

      {mode === 'transfer' && <PickTables title={`Move table ${t.number} to…`} tables={free} onClose={() => setMode(null)} confirmLabel="Move guests" busy={busy === 'transfer'}
        onPick={async ([to]) => { setBusy('transfer'); try { const r = await floorApi.transfer(t._id, to); toast.success(`Moved from table ${r.from} to table ${r.to}`); setMode(null); onChanged(); onClose(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(''); } }} />}
      {mode === 'merge' && <PickTables multiple title={`Merge with table ${t.number}`} tables={free} onClose={() => setMode(null)} confirmLabel="Merge tables" busy={busy === 'merge'}
        onPick={async (ids) => { setBusy('merge'); try { await floorApi.merge(t._id, ids); toast.success('Tables merged'); setMode(null); onChanged(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(''); } }} />}
      {mode === 'close' && <CloseDialog table={t} onClose={() => setMode(null)} onDone={() => { onChanged(); onClose(); }} />}
      {mode === 'assign' && <AssignDialog table={t} onClose={() => setMode(null)} onDone={done} />}
      <Sheet open={mode === 'order'} onClose={() => setMode(null)} title={`Order for table ${owner.number}`} subtitle="Goes straight to the kitchen">
        {mode === 'order' && <OrderBuilder branchId={branchId} extra={{ type: 'dine_in', tableId: owner._id }} placeLabel="Send to kitchen" onPlaced={() => { setMode(null); done(); }} allowDiscount={can(P.DISCOUNTS_APPLY)} />}
      </Sheet>
    </>
  );
}
