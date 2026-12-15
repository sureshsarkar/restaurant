import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Banknote, FileText, Printer, RefreshCw, Receipt, Wallet } from 'lucide-react';
import { PERMISSIONS as P, ORDER_TYPE_LABELS } from '@rms/shared';
import { invoicesApi, openBlob, ordersApi, paymentsApi } from '@/services/api';
import { useBranch } from '@/features/branch/BranchContext';
import { useAuth } from '@/hooks/useAuth';
import { errorMessage } from '@/utils/errors';
import { money } from '@/utils/customerFormat';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';

export const METHODS = [['cash', 'Cash'], ['upi', 'UPI (shown at counter)'], ['gpay', 'Google Pay'], ['phonepe', 'PhonePe'], ['paytm', 'Paytm'], ['debit_card', 'Debit card'], ['credit_card', 'Credit card'], ['netbanking', 'Net banking'], ['other', 'Other']];
const due = (o) => Math.max(0, o.totals.grandTotal - (o.totals.paid || 0));
export const PAY_TONE = { paid: 'green', partial: 'brand', pending: 'neutral', unpaid: 'neutral', failed: 'red', refunded: 'red', partially_refunded: 'brand' };

export function PayDialog({ group, onClose, onDone }) {
  const [method, setMethod] = useState('cash');
  const [amount, setAmount] = useState('');
  const [reference, setReference] = useState('');
  const [tendered, setTendered] = useState('');
  const [busy, setBusy] = useState(false);
  const keyRef = useRef(null);
  useEffect(() => { setMethod('cash'); setAmount(''); setReference(''); setTendered(''); keyRef.current = null; }, [group]);
  const total = group ? group.orders.reduce((a, o) => a + due(o), 0) : 0;
  const paise = amount === '' ? total : Math.round(Number(amount) * 100);
  const bad = !Number.isFinite(paise) || paise < 1 ? 'Enter an amount' : paise > total ? `More than the ${money(total)} due` : null;
  const change = method === 'cash' && tendered ? Math.round(Number(tendered) * 100) - paise : null;

  const submit = async () => {
    setBusy(true);
    keyRef.current ??= crypto.randomUUID(); // a retry after a flaky network cannot take the money twice
    try {
      const r = await paymentsApi.record({ orderIds: group.orders.map((o) => o._id), amount: paise === total ? undefined : paise, method, reference: reference.trim() || undefined }, keyRef.current);
      toast.success(`${money(r.payment.amount)} received${r.invoiceIds?.length ? ' · bill generated' : ''}`);
      onDone(r); onClose();
    } catch (e) { toast.error(errorMessage(e)); if (e?.response?.status) keyRef.current = null; } finally { setBusy(false); }
  };

  return (
    <Dialog open={!!group} onClose={onClose} title={`Take payment · ${group?.label || `Table ${group?.table ?? ''}`}`}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!!bad} onClick={submit}>Receive {bad ? '' : money(paise)}</Button></>}>
      <div className="space-y-3">
        <ul className="rounded-lg bg-neutral-50 p-3 text-sm dark:bg-neutral-800/50">
          {group?.orders.map((o) => <li key={o._id} className="flex justify-between"><span>#{o.orderNo}</span><span className="tabular-nums">{money(due(o))}</span></li>)}
          <li className="mt-1 flex justify-between border-t border-neutral-200 pt-1 font-bold dark:border-neutral-700"><span>Due</span><span className="tabular-nums">{money(total)}</span></li>
        </ul>
        <Field label="Payment method" htmlFor="pm"><Select id="pm" value={method} onChange={(e) => setMethod(e.target.value)}>{METHODS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>
        <Field label="Amount (₹)" htmlFor="pa" hint="Leave empty to take the full amount. Enter less for a part payment or a split bill." error={amount !== '' ? bad : null}>
          <Input id="pa" inputMode="decimal" placeholder={(total / 100).toFixed(2)} value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, '').replace(/(\.\d{0,2}).*/, '$1'))} />
        </Field>
        {method === 'cash' ? (
          <Field label="Cash received (optional)" htmlFor="pt" hint={change != null ? (change >= 0 ? `Change to return: ${money(change)}` : `Short by ${money(-change)}`) : 'Shows the change to give back'}>
            <Input id="pt" inputMode="decimal" value={tendered} onChange={(e) => setTendered(e.target.value.replace(/[^\d.]/g, ''))} />
          </Field>
        ) : (
          <Field label="Reference (optional)" htmlFor="pr" hint="UPI reference, card slip number…"><Input id="pr" maxLength={60} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
        )}
      </div>
    </Dialog>
  );
}

export default function Billing() {
  const { branch } = useBranch();
  const { can } = useAuth();
  const [orders, setOrders] = useState(null);
  const [error, setError] = useState(null);
  const [paying, setPaying] = useState(null);
  const [busy, setBusy] = useState(null);
  const [width, setWidth] = useState(() => localStorage.getItem('rms-receipt-width') || '80mm');

  const load = useCallback(async () => {
    if (!branch) return;
    try {
      const r = await ordersApi.list({ branch: branch._id, status: 'placed,confirmed,preparing,ready,served', limit: 100 });
      setOrders(r.data); setError(null);
    } catch (e) { setError(errorMessage(e)); }
  }, [branch]);
  useEffect(() => { setOrders(null); load(); }, [load]);
  useEffect(() => { const t = setInterval(() => document.visibilityState === 'visible' && load(), 10000); return () => clearInterval(t); }, [load]);
  useEffect(() => localStorage.setItem('rms-receipt-width', width), [width]);

  // One bill per table visit: group by dining session.
  const groups = useMemo(() => {
    const m = new Map();
    for (const o of orders || []) {
      const k = String(o.tableSession || o._id);
      if (!m.has(k)) m.set(k, { key: k, table: o.table?.number ?? '—', label: o.table ? undefined : `${ORDER_TYPE_LABELS[o.type] || 'Order'} #${o.orderNo}`, orders: [], at: o.createdAt });
      m.get(k).orders.push(o);
    }
    return [...m.values()].map((g) => ({ ...g, orders: g.orders.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt)), total: g.orders.reduce((a, o) => a + o.totals.grandTotal, 0), paid: g.orders.reduce((a, o) => a + (o.totals.paid || 0), 0) }))
      .filter((g) => g.orders.some((o) => due(o) > 0 || !o.invoice)).sort((a, b) => new Date(a.at) - new Date(b.at));
  }, [orders]);

  const bill = async (g) => {
    const unbilled = g.orders.filter((o) => !o.invoice);
    if (!unbilled.length) return;
    setBusy(g.key);
    try { const inv = await invoicesApi.create(unbilled.map((o) => o._id)); toast.success(`Bill ${inv.invoiceNo} created`); await openBlob(invoicesApi.pdfPath(inv._id), { format: width }); load(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(null); }
  };
  const print = async (g) => {
    const id = g.orders.find((o) => o.invoice)?.invoice;
    if (!id) return;
    try { await openBlob(invoicesApi.pdfPath(id), { format: width }); } catch (e) { toast.error(errorMessage(e)); }
  };
  const afterPay = async (r) => {
    await load();
    if (r.invoiceIds?.length) { try { await openBlob(invoicesApi.pdfPath(r.invoiceIds[0]), { format: width }); } catch { /* the bill can be reprinted from the card */ } }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h1 className="text-xl font-bold">Billing</h1><p className="text-sm text-neutral-500">{branch?.name} · open bills by table, refreshed every 10 seconds</p></div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1 text-sm"><Printer size={15} className="text-neutral-400" /><span className="sr-only">Receipt size</span>
            <Select className="h-9 w-28" value={width} onChange={(e) => setWidth(e.target.value)}><option value="80mm">80 mm</option><option value="58mm">58 mm</option><option value="a4">A4</option></Select></label>
          <Button variant="outline" onClick={load}><RefreshCw size={16} />Refresh</Button>
        </div>
      </div>
      {error && !orders && <ErrorState message={error} onRetry={load} />}
      {!orders && !error && <div className="grid gap-3 md:grid-cols-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-48" />)}</div>}
      {orders && groups.length === 0 && <EmptyState icon={Wallet} title="No open bills" description="Tables with orders waiting to be paid or billed show up here." />}
      <div className="grid gap-3 lg:grid-cols-2">
        {groups.map((g) => {
          const owed = g.total - g.paid;
          const unbilled = g.orders.some((o) => !o.invoice);
          return (
            <Card key={g.key} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div><p className="text-lg font-bold">{g.label || `Table ${g.table}`}</p><p className="text-xs text-neutral-500">{g.orders.length} order{g.orders.length > 1 ? 's' : ''}{g.orders[0].customerName ? ` · ${g.orders[0].customerName}` : ''}</p></div>
                <div className="text-right"><p className="text-xl font-bold tabular-nums">{money(owed)}</p><p className="text-xs text-neutral-500">{owed > 0 ? 'to collect' : 'settled'}</p></div>
              </div>
              <ul className="mt-3 divide-y divide-neutral-100 text-sm dark:divide-neutral-800">
                {g.orders.map((o) => (
                  <li key={o._id} className="flex items-center justify-between gap-2 py-1.5">
                    <span>#{o.orderNo} <Badge tone={PAY_TONE[o.paymentStatus]}>{o.paymentStatus.replace('_', ' ')}</Badge>{o.paymentMode === 'prepaid' && o.paymentStatus !== 'paid' && <span className="ml-1 text-xs text-neutral-500">online</span>}</span>
                    <span className="tabular-nums">{money(o.totals.grandTotal)}{o.totals.paid > 0 && o.totals.paid < o.totals.grandTotal && <span className="block text-right text-xs text-neutral-500">{money(due(o))} due</span>}</span>
                  </li>
                ))}
              </ul>
              <div className="mt-3 flex flex-wrap justify-end gap-2">
                {can(P.INVOICES_MANAGE) && unbilled && <Button size="sm" variant="outline" loading={busy === g.key} onClick={() => bill(g)}><FileText size={14} />Generate bill</Button>}
                {!unbilled && g.orders.some((o) => o.invoice) && <Button size="sm" variant="outline" onClick={() => print(g)}><Printer size={14} />Print bill</Button>}
                {can(P.PAYMENTS_TAKE) && owed > 0 && <Button size="sm" onClick={() => setPaying({ ...g, orders: g.orders.filter((o) => due(o) > 0) })}><Banknote size={14} />Take payment</Button>}
              </div>
            </Card>
          );
        })}
      </div>
      <PayDialog group={paying} onClose={() => setPaying(null)} onDone={afterPay} />
      <p className="flex items-center gap-1 text-xs text-neutral-500"><Receipt size={13} />Online payments are matched automatically. Refunds and reconciliation are on the Payments page.</p>
    </div>
  );
}
