import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { ArrowDownToLine, ArrowUpFromLine, Lock, Printer, RefreshCw, Unlock } from 'lucide-react';
import { PERMISSIONS as P } from '@rms/shared';
import { registerApi } from '@/services/api';
import { useBranch } from '@/features/branch/BranchContext';
import { useAuth } from '@/hooks/useAuth';
import { errorMessage } from '@/utils/errors';
import { money } from '@/utils/customerFormat';
import { rupeesToPaise } from '@/utils/money';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

const fmtTime = (d) => new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
const METHOD = { cash: 'Cash', upi: 'UPI', gpay: 'Google Pay', phonepe: 'PhonePe', paytm: 'Paytm', debit_card: 'Debit card', credit_card: 'Credit card', netbanking: 'Net banking', razorpay: 'Online (Razorpay)', other: 'Other' };
const Row = ({ label, value, strong, tone }) => <div className={cn('flex justify-between py-1', strong && 'border-t pt-2 font-bold dark:border-neutral-700', tone)}><span>{label}</span><span className="tabular-nums">{value}</span></div>;

/** The shift's numbers, laid out so they can be read on screen or printed as the shift report. */
function Summary({ reg }) {
  const s = reg.summary;
  return (
    <div className="text-sm">
      <Row label="Opening float" value={money(reg.openingCash)} />
      <Row label="Cash sales" value={`+ ${money(s.cashSales)}`} />
      <Row label="Cash refunds" value={`− ${money(s.cashRefunds)}`} />
      <Row label="Paid in" value={`+ ${money(s.payIn)}`} />
      <Row label="Paid out" value={`− ${money(s.payOut)}`} />
      <Row label="Cash that should be in the drawer" value={money(s.expectedCash)} strong />
      {reg.status === 'closed' && (<>
        <Row label="Counted" value={money(reg.countedCash)} />
        <Row label={s.variance === 0 ? 'Balanced' : s.variance > 0 ? 'Over' : 'Short'} value={money(Math.abs(s.variance || 0))} tone={s.variance === 0 ? 'text-green-600' : 'text-red-600'} strong />
      </>)}
      <p className="mb-1 mt-3 font-semibold">All takings by method</p>
      {s.byMethod.length === 0 ? <p className="text-neutral-500">No payments yet.</p> : s.byMethod.map((m) => <Row key={m.method} label={`${METHOD[m.method] || m.method} (${m.count})${m.refunded ? ` · refunded ${money(m.refunded)}` : ''}`} value={money(m.amount - m.refunded)} />)}
      <Row label="Total sales taken" value={money(s.grossSales)} strong />
    </div>
  );
}

function ReportDialog({ id, onClose }) {
  const [reg, setReg] = useState(null);
  useEffect(() => { setReg(null); if (id) registerApi.get(id).then(setReg).catch((e) => { toast.error(errorMessage(e)); onClose(); }); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Dialog open={!!id} onClose={onClose} wide title="Shift report" footer={<><Button variant="outline" onClick={onClose}>Close</Button><Button onClick={() => window.print()} disabled={!reg}><Printer className="h-4 w-4" /> Print</Button></>}>
      {!reg ? <Skeleton className="h-48" /> : (
        <div className="print-area space-y-3">
          <div><h2 className="text-lg font-bold">Shift report · {reg.cashierName}</h2><p className="text-xs text-neutral-500">Opened {fmtTime(reg.openedAt)}{reg.closedAt ? ` · closed ${fmtTime(reg.closedAt)}` : ' · still open'}</p></div>
          <Summary reg={reg} />
          {reg.movements.length > 0 && <div><p className="mb-1 text-sm font-semibold">Cash in / out</p>{reg.movements.map((m) => <Row key={m._id} label={`${m.type === 'pay_in' ? 'In' : 'Out'} · ${m.reason}`} value={money(m.amount)} />)}</div>}
          {reg.note && <p className="rounded bg-amber-50 p-2 text-sm dark:bg-amber-900/20">Note: {reg.note}</p>}
          {reg.paymentList.length > 0 && <div className="text-xs"><p className="mb-1 text-sm font-semibold">Payments ({reg.paymentList.length})</p>{reg.paymentList.map((p) => <Row key={p._id} label={`${new Date(p.at).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })} · ${METHOD[p.method] || p.method}${p.orders.length ? ` · #${p.orders.join(', #')}` : ''}`} value={money(p.amount)} />)}</div>}
          {reg.refundList.length > 0 && <div className="text-xs"><p className="mb-1 text-sm font-semibold">Refunds</p>{reg.refundList.map((r) => <Row key={r._id} label={`${METHOD[r.method] || r.method} · ${r.reason}`} value={`− ${money(r.amount)}`} />)}</div>}
        </div>
      )}
    </Dialog>
  );
}

function MoneyDialog({ kind, branchId, onClose, onDone }) {
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const paise = rupeesToPaise(amount);
  const bad = !Number.isFinite(paise) || paise < 1;
  const submit = async () => {
    setBusy(true);
    try { await registerApi.movement(branchId, { type: kind, amount: paise, reason: reason.trim() }); toast.success(kind === 'pay_in' ? 'Cash added' : 'Cash taken out'); onDone(); onClose(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title={kind === 'pay_in' ? 'Add cash to the drawer' : 'Take cash out of the drawer'} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={bad || reason.trim().length < 3} onClick={submit}>Save</Button></>}>
      <div className="space-y-3">
        <Field label="Amount (₹)" htmlFor="mv-amt"><Input id="mv-amt" inputMode="decimal" autoFocus value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ''))} /></Field>
        <Field label="Reason" htmlFor="mv-why" hint={kind === 'pay_in' ? 'e.g. extra change from the safe' : 'e.g. vegetable vendor, gas cylinder'}><Input id="mv-why" maxLength={120} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

function CloseDialog({ reg, branchId, onClose, onDone }) {
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const paise = counted === '' ? NaN : rupeesToPaise(counted);
  const variance = Number.isFinite(paise) ? paise - reg.summary.expectedCash : null;
  const needNote = variance !== null && variance !== 0;
  const submit = async () => {
    setBusy(true);
    try { const r = await registerApi.close(branchId, paise, note.trim()); toast.success('Till closed'); onDone(r); onClose(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title="Count the drawer and close" footer={<><Button variant="outline" onClick={onClose}>Not yet</Button><Button loading={busy} disabled={!Number.isFinite(paise) || (needNote && note.trim().length < 3)} onClick={submit}><Lock className="h-4 w-4" /> Close till</Button></>}>
      <div className="space-y-3">
        <p className="text-sm text-neutral-600 dark:text-neutral-300">Count all the cash in the drawer, including the float, and enter the total. Closing ends your shift; you cannot take cash again until you open a new till.</p>
        <Field label="Cash counted (₹)" htmlFor="cl-amt" hint={variance === null ? 'Count the notes and coins, not the screen.' : variance === 0 ? 'Balanced ✓' : `${variance > 0 ? 'Over' : 'Short'} by ${money(Math.abs(variance))}`}>
          <Input id="cl-amt" inputMode="decimal" autoFocus value={counted} onChange={(e) => setCounted(e.target.value.replace(/[^\d.]/g, ''))} />
        </Field>
        {needNote && <Field label="Explain the difference" htmlFor="cl-note"><Input id="cl-note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>}
      </div>
    </Dialog>
  );
}

function Daily({ branchId }) {
  const [date, setDate] = useState('');
  const [d, setD] = useState(null);
  const [error, setError] = useState(null);
  const [report, setReport] = useState(null);
  const load = useCallback(() => registerApi.daily(branchId, date || undefined).then((r) => { setD(r); setError(null); }).catch((e) => setError(errorMessage(e))), [branchId, date]);
  useEffect(() => { setD(null); load(); }, [load]);
  if (error && !d) return <ErrorState message={error} onRetry={load} />;
  if (!d) return <Skeleton className="h-48" />;
  const t = d.totals;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-end gap-3"><Field label="Day" htmlFor="daily-date"><Input id="daily-date" type="date" value={date || d.date} max={d.date} onChange={(e) => setDate(e.target.value)} /></Field><Button variant="outline" onClick={load}><RefreshCw className="h-4 w-4" /> Refresh</Button></div>
      {d.open > 0 && <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-900/20 dark:text-amber-300">{d.open} till{d.open > 1 ? 's are' : ' is'} still open, so today's figures are not final.</p>}
      <Card className="print-area p-4 text-sm">
        <h2 className="mb-2 text-lg font-bold">Daily cash reconciliation · {d.date}</h2>
        <Row label="Opening floats" value={money(t.opening)} /><Row label="Cash sales" value={`+ ${money(t.cashSales)}`} /><Row label="Cash refunds" value={`− ${money(t.cashRefunds)}`} />
        <Row label="Paid in / out" value={`+ ${money(t.payIn)} / − ${money(t.payOut)}`} />
        <Row label="Expected cash" value={money(t.expectedCash)} strong /><Row label="Counted (closed tills)" value={money(t.counted)} />
        <Row label="Variance" value={`${t.variance > 0 ? '+' : t.variance < 0 ? '−' : ''}${money(Math.abs(t.variance))}`} tone={t.variance === 0 ? 'text-green-600' : 'text-red-600'} strong />
        <Row label="Total takings / refunded" value={`${money(t.grossSales)} / ${money(t.refunded)}`} />
        {d.unlinkedCash.count > 0 && <p className="mt-3 rounded bg-amber-50 p-2 text-amber-800 dark:bg-amber-900/20 dark:text-amber-300">Cash taken outside any till: {money(d.unlinkedCash.received)} in, {money(d.unlinkedCash.returned)} out ({d.unlinkedCash.count} entries). It is not in the figures above.</p>}
      </Card>
      {!d.registers.length ? <Card><EmptyState title="No tills opened that day" /></Card> : (
        <Card className="divide-y dark:divide-neutral-800">
          {d.registers.map((r) => (
            <div key={r._id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm">
              <span><b>{r.cashierName}</b> · {fmtTime(r.openedAt)} <Badge tone={r.status === 'open' ? 'green' : 'neutral'}>{r.status}</Badge></span>
              <span className="flex items-center gap-3">{r.status === 'closed' && <span className={cn('tabular-nums', r.summary.variance === 0 ? 'text-green-600' : 'text-red-600')}>{r.summary.variance === 0 ? 'Balanced' : `${r.summary.variance > 0 ? 'Over' : 'Short'} ${money(Math.abs(r.summary.variance))}`}</span>}<Button size="sm" variant="outline" onClick={() => setReport(r._id)}>Report</Button></span>
            </div>
          ))}
        </Card>
      )}
      <ReportDialog id={report} onClose={() => setReport(null)} />
    </div>
  );
}

export default function Register() {
  const { branch } = useBranch();
  const { can, user } = useAuth();
  const [tab, setTab] = useState('till');
  const [reg, setReg] = useState(undefined);
  const [history, setHistory] = useState(null);
  const [error, setError] = useState(null);
  const [float, setFloat] = useState('');
  const [busy, setBusy] = useState(false);
  const [dlg, setDlg] = useState(null);
  const [report, setReport] = useState(null);
  const sees = ['owner', 'manager', 'super_admin'].includes(user.role);

  const load = useCallback(async () => {
    if (!branch) return;
    try {
      const [c, h] = await Promise.all([registerApi.current(branch._id), registerApi.list({ branch: branch._id, status: 'closed', limit: 15 })]);
      setReg(c); setHistory(h.data || h.items || []); setError(null);
    } catch (e) { setError(errorMessage(e)); }
  }, [branch]);
  useEffect(() => { load(); }, [load]);
  if (!can(P.REGISTER_MANAGE)) return <ErrorState message="You do not have access to the cash register." />;
  if (error && reg === undefined) return <ErrorState message={error} onRetry={load} />;

  const open = async () => {
    setBusy(true);
    try { setReg(await registerApi.open(branch._id, rupeesToPaise(float || '0'))); toast.success('Till opened'); setFloat(''); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2"><div><h1 className="text-2xl font-bold">Cash register</h1><p className="text-sm text-neutral-500">{branch?.name} · your drawer, shifts and the day's cash reconciliation</p></div>
        {sees && <div role="tablist" className="inline-flex rounded-lg border p-0.5 text-sm dark:border-neutral-700">{[['till', 'My till'], ['daily', 'Daily reconciliation']].map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('rounded-md px-4 py-1.5', tab === k ? 'bg-brand-500 text-white' : '')}>{l}</button>)}</div>}</div>

      {tab === 'daily' && sees ? <Daily branchId={branch._id} /> : reg === undefined ? <Skeleton className="h-56" /> : (
        <>
          {!reg ? (
            <Card className="max-w-lg space-y-3 p-5">
              <h2 className="flex items-center gap-2 text-lg font-semibold"><Unlock className="h-5 w-5 text-brand-500" aria-hidden /> Open your till</h2>
              <p className="text-sm text-neutral-500">Count the cash you are starting with (the float) and enter it. Every cash payment you take is then tracked against this drawer.</p>
              <Field label="Opening float (₹)" htmlFor="float" hint="Enter 0 if the drawer is empty."><Input id="float" inputMode="decimal" value={float} onChange={(e) => setFloat(e.target.value.replace(/[^\d.]/g, ''))} /></Field>
              <Button loading={busy} onClick={open}>Open till</Button>
            </Card>
          ) : (
            <Card className="space-y-3 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="flex items-center gap-2 text-lg font-semibold"><Unlock className="h-5 w-5 text-green-600" aria-hidden /> Till open since {fmtTime(reg.openedAt)}</h2>
                <div className="flex flex-wrap gap-2"><Button variant="outline" size="sm" onClick={() => setDlg('pay_in')}><ArrowDownToLine className="h-4 w-4" /> Pay in</Button><Button variant="outline" size="sm" onClick={() => setDlg('pay_out')}><ArrowUpFromLine className="h-4 w-4" /> Pay out</Button><Button variant="outline" size="sm" onClick={() => setReport(reg._id)}><Printer className="h-4 w-4" /> Report</Button><Button size="sm" onClick={() => setDlg('close')}><Lock className="h-4 w-4" /> Close till</Button></div></div>
              <Summary reg={reg} />
            </Card>
          )}
          <section aria-label="Closed shifts"><h2 className="mb-2 font-semibold">Recent closed shifts</h2>
            {!history ? <Skeleton className="h-24" /> : !history.length ? <Card><EmptyState title="No closed shifts yet" /></Card> : (
              <Card className="divide-y dark:divide-neutral-800">{history.map((r) => (
                <div key={r._id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"><span>{sees && <b>{r.cashierName} · </b>}{fmtTime(r.openedAt)} → {fmtTime(r.closedAt)}</span>
                  <span className="flex items-center gap-3"><span className={cn('tabular-nums', r.summary.variance === 0 ? 'text-green-600' : 'text-red-600')}>{r.summary.variance === 0 ? 'Balanced' : `${r.summary.variance > 0 ? 'Over' : 'Short'} ${money(Math.abs(r.summary.variance))}`}</span><Button size="sm" variant="outline" onClick={() => setReport(r._id)}>Report</Button></span></div>
              ))}</Card>
            )}
          </section>
        </>
      )}
      {(dlg === 'pay_in' || dlg === 'pay_out') && <MoneyDialog kind={dlg} branchId={branch._id} onClose={() => setDlg(null)} onDone={load} />}
      {dlg === 'close' && reg && <CloseDialog reg={reg} branchId={branch._id} onClose={() => setDlg(null)} onDone={() => load()} />}
      <ReportDialog id={report} onClose={() => setReport(null)} />
    </div>
  );
}
