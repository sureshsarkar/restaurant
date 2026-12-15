import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle2, RefreshCw, Undo2, Wallet } from 'lucide-react';
import { PERMISSIONS as P } from '@rms/shared';
import { paymentsApi, refundsApi } from '@/services/api';
import { useBranch } from '@/features/branch/BranchContext';
import { useAuth } from '@/hooks/useAuth';
import { errorMessage } from '@/utils/errors';
import { money } from '@/utils/customerFormat';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/input';

const TONE = { captured: 'green', created: 'neutral', pending: 'neutral', failed: 'red', refunded: 'red', partially_refunded: 'brand', processed: 'green' };
const when = (d) => new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const label = (p) => (p.provider === 'manual' ? p.method.replace('_', ' ') : `online${p.gatewayMethod ? ` · ${p.gatewayMethod}` : ''}${p.provider === 'mock' ? ' (test)' : ''}`);
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

function RefundDialog({ target, onClose, onDone }) {
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const keyRef = useRef(null);
  useEffect(() => { setAmount(''); setReason(target?.reason || ''); keyRef.current = null; }, [target]);
  const left = target ? target.payment.amount - target.payment.refundedAmount : 0;
  const paise = amount === '' ? left : Math.round(Number(amount) * 100);
  const bad = !Number.isFinite(paise) || paise < 1 ? 'Enter an amount' : paise > left ? `At most ${money(left)} can be refunded` : null;
  const submit = async () => {
    setBusy(true);
    keyRef.current ??= crypto.randomUUID();
    try {
      const r = await refundsApi.create({ paymentId: target.payment._id, amount: paise === left ? undefined : paise, reason: reason.trim() }, keyRef.current);
      toast.success(r.pending ? 'Refund started - the bank is still processing it' : `${money(r.refund.amount)} refunded${r.creditNoteIds?.length ? ' · credit note issued' : ''}`);
      onDone(); onClose();
    } catch (e) { toast.error(errorMessage(e)); if (e?.response?.status) keyRef.current = null; } finally { setBusy(false); }
  };
  const manual = target?.payment.provider === 'manual';
  return (
    <Dialog open={!!target} onClose={onClose} title="Refund payment"
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="danger" loading={busy} disabled={!!bad || reason.trim().length < 3} onClick={submit}>Refund {bad ? '' : money(paise)}</Button></>}>
      <div className="space-y-3">
        <p className="rounded-lg bg-neutral-50 p-3 text-sm dark:bg-neutral-800/50">{money(target?.payment.amount)} paid by {target && label(target.payment)}{target?.payment.refundedAmount > 0 && <> · {money(target.payment.refundedAmount)} already refunded</>}</p>
        <Field label="Amount (₹)" htmlFor="ra" hint={`Leave empty to refund the remaining ${money(left)}`} error={amount !== '' ? bad : null}>
          <Input id="ra" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, '').replace(/(\.\d{0,2}).*/, '$1'))} />
        </Field>
        <Field label="Reason (required)" htmlFor="rr"><Input id="rr" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Item not served, billed twice" /></Field>
        <p className="text-xs text-neutral-500">{manual ? 'This payment was taken at the counter: hand the money back to the customer, then confirm here so the books match.' : 'The money goes back to the customer’s original payment method through Razorpay (usually 5–7 working days).'} A credit note is issued automatically.</p>
      </div>
    </Dialog>
  );
}

function Payments({ branch }) {
  const { can } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('');
  const [refunding, setRefunding] = useState(null);
  const load = useCallback(async () => {
    try { setData(await paymentsApi.list({ branch: branch._id, page, limit: 20, status: status || undefined })); setError(null); } catch (e) { setError(errorMessage(e)); }
  }, [branch, page, status]);
  useEffect(() => { setData(null); load(); }, [load]);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter payments">
        {[['', 'All'], ['captured', 'Received'], ['partially_refunded', 'Part refunded'], ['refunded', 'Refunded'], ['failed', 'Failed'], ['created', 'Not completed']].map(([v, l]) => (
          <button key={v} role="tab" aria-selected={status === v} onClick={() => { setStatus(v); setPage(1); }} className={`rounded-full px-3 py-1 text-sm ${status === v ? 'bg-brand-500 text-white' : 'bg-neutral-100 dark:bg-neutral-800'}`}>{l}</button>
        ))}
      </div>
      {error && !data && <ErrorState message={error} onRetry={load} />}
      {!data && !error && <Skeleton className="h-64" />}
      {data?.items.length === 0 && <EmptyState icon={Wallet} title="No payments" description="Payments taken at the counter and online show up here." />}
      {data?.items.length > 0 && (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="text-left text-xs uppercase text-neutral-500"><tr><th className="p-3">When</th><th>Orders</th><th>Method</th><th className="text-right">Amount</th><th>Status</th><th /></tr></thead>
            <tbody>
              {data.items.map((p) => (
                <tr key={p._id} className="border-t border-neutral-100 dark:border-neutral-800">
                  <td className="p-3 whitespace-nowrap">{when(p.createdAt)}</td>
                  <td>{p.orders.map((o) => `#${o.orderNo}${o.table ? ` (T${o.table})` : ''}`).join(', ')}</td>
                  <td className="capitalize">{label(p)}{p.receivedBy?.name && <span className="block text-xs text-neutral-500">{p.receivedBy.name}</span>}</td>
                  <td className="text-right tabular-nums">{money(p.amount)}{p.refundedAmount > 0 && <span className="block text-xs text-red-600">−{money(p.refundedAmount)}</span>}{p.excess > 0 && <span className="block text-xs text-amber-600">{money(p.excess)} extra</span>}</td>
                  <td><Badge tone={TONE[p.status]}>{p.status.replace('_', ' ')}</Badge>{p.failureReason && <span className="block text-xs text-neutral-500">{p.failureReason}</span>}</td>
                  <td className="pr-3 text-right">{can(P.REFUNDS_MANAGE) && ['captured', 'partially_refunded'].includes(p.status) && <Button size="sm" variant="outline" onClick={() => setRefunding({ payment: p })}><Undo2 size={14} />Refund</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {data?.meta?.pages > 1 && <Pager meta={data.meta} onPage={setPage} />}
      <RefundDialog target={refunding} onClose={() => setRefunding(null)} onDone={load} />
    </div>
  );
}

const Pager = ({ meta, onPage }) => (
  <div className="flex items-center justify-center gap-3 text-sm"><Button size="sm" variant="outline" disabled={meta.page <= 1} onClick={() => onPage(meta.page - 1)}>Previous</Button><span>Page {meta.page} of {meta.pages}</span><Button size="sm" variant="outline" disabled={meta.page >= meta.pages} onClick={() => onPage(meta.page + 1)}>Next</Button></div>
);

function Refunds({ branch }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(1);
  const load = useCallback(async () => { try { setData(await refundsApi.list({ branch: branch._id, page, limit: 20 })); setError(null); } catch (e) { setError(errorMessage(e)); } }, [branch, page]);
  useEffect(() => { setData(null); load(); }, [load]);
  return (
    <div className="space-y-3">
      {error && !data && <ErrorState message={error} onRetry={load} />}
      {!data && !error && <Skeleton className="h-48" />}
      {data?.items.length === 0 && <EmptyState icon={Undo2} title="No refunds yet" description="Refunds and their credit notes are listed here." />}
      {data?.items.length > 0 && (
        <Card className="overflow-x-auto"><table className="w-full min-w-[620px] text-sm">
          <thead className="text-left text-xs uppercase text-neutral-500"><tr><th className="p-3">When</th><th>Order</th><th className="text-right">Amount</th><th>Reason</th><th>Credit note</th><th>Status</th></tr></thead>
          <tbody>{data.items.map((r) => (
            <tr key={r._id} className="border-t border-neutral-100 dark:border-neutral-800">
              <td className="p-3 whitespace-nowrap">{when(r.createdAt)}<span className="block text-xs text-neutral-500">{r.requestedBy?.name}</span></td>
              <td>{r.order ? `#${r.order.orderNo}` : '—'}</td><td className="text-right tabular-nums">{money(r.amount)}</td>
              <td className="max-w-[16rem] truncate" title={r.reason}>{r.reason}</td><td>{r.creditNotes?.map((c) => c.invoiceNo).join(', ') || '—'}</td>
              <td><Badge tone={TONE[r.status]}>{r.status}</Badge>{r.failureReason && <span className="block text-xs text-red-600">{r.failureReason}</span>}</td>
            </tr>))}</tbody>
        </table></Card>
      )}
      {data?.meta?.pages > 1 && <Pager meta={data.meta} onPage={setPage} />}
    </div>
  );
}

function Reconciliation({ branch }) {
  const { can } = useAuth();
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [refunding, setRefunding] = useState(null);
  const load = useCallback(async () => { try { setData(await paymentsApi.reconciliation({ branch: branch._id, from, to })); setError(null); } catch (e) { setError(errorMessage(e)); } }, [branch, from, to]);
  useEffect(() => { setData(null); load(); }, [load]);
  const markDone = async () => {
    try {
      const all = await paymentsApi.list({ branch: branch._id, status: 'captured', limit: 100 });
      const ids = all.items.filter((p) => !p.reconciledAt && p.capturedAt >= data.from && p.capturedAt < data.to).map((p) => p._id);
      if (!ids.length) { toast.message('Everything in this range is already reconciled'); return; }
      const r = await paymentsApi.markReconciled(ids); toast.success(`${r.reconciled} payments marked reconciled`); load();
    } catch (e) { toast.error(errorMessage(e)); }
  };
  const recover = async () => { try { const r = await paymentsApi.recover(); toast.success(`Checked pending online payments: ${r.recovered} recovered, ${r.expired} expired`); load(); } catch (e) { toast.error(errorMessage(e)); } };
  const t = data?.totals;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="From" htmlFor="rf"><Input id="rf" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To" htmlFor="rt"><Input id="rt" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} /></Field>
        <Button variant="outline" onClick={load}><RefreshCw size={16} />Refresh</Button>
        {can(P.PAYMENTS_TAKE) && <Button variant="outline" onClick={recover}>Check pending online payments</Button>}
      </div>
      {error && !data && <ErrorState message={error} onRetry={load} />}
      {!data && !error && <Skeleton className="h-56" />}
      {t && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {[['Collected', t.gross], ['Online', t.online], ['Counter', t.offline], ['Refunded', t.refunded], ['Net', t.net]].map(([k, v]) => (
              <Card key={k} className="p-3"><p className="text-xs text-neutral-500">{k}</p><p className="text-lg font-bold tabular-nums">{money(v)}</p></Card>
            ))}
          </div>
          <p className="text-xs text-neutral-500">{t.payments} payments · {t.unreconciled} not yet reconciled · times in {data.timezone}</p>
          <Card className="overflow-x-auto"><table className="w-full text-sm">
            <thead className="text-left text-xs uppercase text-neutral-500"><tr><th className="p-3">Method</th><th>Source</th><th className="text-right">Payments</th><th className="text-right">Amount</th><th className="pr-3 text-right">Refunded</th></tr></thead>
            <tbody>{data.byMethod.length === 0 && <tr><td colSpan={5} className="p-4 text-center text-neutral-500">No payments in this range</td></tr>}
              {data.byMethod.map((m) => <tr key={`${m.provider}${m.method}`} className="border-t border-neutral-100 capitalize dark:border-neutral-800"><td className="p-3">{m.method.replace('_', ' ')}</td><td>{m.provider === 'manual' ? 'counter' : m.provider === 'mock' ? 'online (test)' : 'online'}</td><td className="text-right tabular-nums">{m.count}</td><td className="text-right tabular-nums">{money(m.amount)}</td><td className="pr-3 text-right tabular-nums">{m.refunded ? money(m.refunded) : '—'}</td></tr>)}</tbody>
          </table></Card>
          {data.issues.refundsDue.length > 0 && (
            <Card className="border-amber-300 p-4"><p className="flex items-center gap-2 font-semibold"><AlertTriangle size={16} className="text-amber-600" />Money to give back</p>
              <ul className="mt-2 space-y-2 text-sm">{data.issues.refundsDue.map((x) => (
                <li key={`${x.kind}${x.paymentId || x.orderId}`} className="flex flex-wrap items-center justify-between gap-2"><span>{x.orderNo ? `Order #${x.orderNo}` : 'Payment'} · {x.why}</span>
                  <span className="flex items-center gap-2"><b className="tabular-nums">{money(x.amount)}</b>{can(P.REFUNDS_MANAGE) && x.kind === 'excess' && <Button size="sm" variant="outline" onClick={() => paymentsApi.list({ branch: branch._id, limit: 100 }).then((r) => { const p = r.items.find((y) => y._id === x.paymentId); if (p) setRefunding({ payment: p, reason: 'Paid after the bill was settled' }); })}>Refund</Button>}</span></li>))}
              </ul><p className="mt-2 text-xs text-neutral-500">For a cancelled order, open the Payments tab and refund that order’s payment.</p></Card>
          )}
          {data.issues.staleOnlineAttempts.length > 0 && (
            <Card className="p-4"><p className="font-semibold">Online payments that never finished ({data.issues.staleOnlineAttempts.length})</p><p className="mt-1 text-xs text-neutral-500">These are checked against the gateway automatically every minute and expire after 30 minutes. If a customer says money was deducted, use “Check pending online payments”.</p></Card>
          )}
          {data.issues.refundsDue.length === 0 && data.issues.staleOnlineAttempts.length === 0 && <p className="flex items-center gap-2 text-sm text-green-700 dark:text-green-400"><CheckCircle2 size={16} />Nothing needs attention.</p>}
          {can(P.PAYMENTS_TAKE) && t.unreconciled > 0 && <Button onClick={markDone}><CheckCircle2 size={16} />Mark this range as reconciled</Button>}
        </>
      )}
      <RefundDialog target={refunding} onClose={() => setRefunding(null)} onDone={load} />
    </div>
  );
}

export default function PaymentsPage() {
  const { branch } = useBranch();
  const [tab, setTab] = useState('payments');
  return (
    <div className="space-y-4">
      <div><h1 className="text-xl font-bold">Payments & refunds</h1><p className="text-sm text-neutral-500">{branch?.name} · every rupee in and out, with end-of-day reconciliation</p></div>
      <div className="flex gap-2 border-b border-neutral-200 dark:border-neutral-800" role="tablist">
        {[['payments', 'Payments'], ['refunds', 'Refunds'], ['reconciliation', 'Reconciliation']].map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`-mb-px border-b-2 px-3 py-2 text-sm font-medium ${tab === k ? 'border-brand-500 text-brand-600' : 'border-transparent text-neutral-500'}`}>{l}</button>
        ))}
      </div>
      {branch && tab === 'payments' && <Payments branch={branch} />}
      {branch && tab === 'refunds' && <Refunds branch={branch} />}
      {branch && tab === 'reconciliation' && <Reconciliation branch={branch} />}
    </div>
  );
}
