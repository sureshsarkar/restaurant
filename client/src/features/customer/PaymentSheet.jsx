import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { motion, AnimatePresence } from 'framer-motion';
import { CheckCircle2, CreditCard, FileText, FlaskConical, Loader2, Minus, Plus, ShieldCheck, X, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { errorMessage } from '@/utils/errors';
import { money } from '@/utils/customerFormat';
import { payApi } from '@/services/customerApi';
import { loadCheckout } from './loadCheckout';

const MIN_ONLINE = 100;
const wait = (ms) => new Promise((r) => { setTimeout(r, ms); });

/** The part of the bill each of `n` people pays when splitting equally (the last person absorbs the odd paise). */
export const equalShare = (total, n) => Math.ceil(total / Math.max(1, n));

/**
 * Pay (part of) the table's bill online. Every rupee figure shown here is a suggestion: the server recomputes what is
 * owed, and only ever accepts "up to the outstanding balance" - the browser can never set a price.
 */
export default function PaymentSheet({ open, bill, onClose, onChanged, preselect }) {
  const [picked, setPicked] = useState([]);
  const [mode, setMode] = useState('full'); // full | split | custom
  const [people, setPeople] = useState(2);
  const [custom, setCustom] = useState('');
  const [phase, setPhase] = useState('choose'); // choose | working | test | checking | done | failed
  const [message, setMessage] = useState('');
  const [attempt, setAttempt] = useState(null);
  const keyRef = useRef(null);

  const owing = useMemo(() => (bill?.orders || []).filter((o) => o.outstanding > 0), [bill]);
  useEffect(() => {
    if (!open) return;
    setPhase('choose'); setMessage(''); setMode('full'); setCustom(''); setAttempt(null); keyRef.current = null;
    setPicked((preselect?.length ? preselect : (bill?.orders || []).filter((o) => o.outstanding > 0).map((o) => o._id)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const chosen = owing.filter((o) => picked.includes(o._id));
  const balance = chosen.reduce((a, o) => a + o.outstanding, 0);
  const amount = mode === 'full' ? balance : mode === 'split' ? Math.min(balance, equalShare(balance, people)) : Math.round((Number(custom) || 0) * 100);
  const valid = balance > 0 && Number.isInteger(amount) && amount <= balance && (amount >= MIN_ONLINE || amount === balance);
  const problem = mode === 'custom' && custom && !valid ? (amount > balance ? `That is more than the ${money(balance)} due` : 'The smallest online payment is ₹1') : null;

  const finish = useCallback(async (id) => {
    await onChanged?.();
    setPhase('done'); setAttempt((a) => ({ ...a, paymentId: id }));
  }, [onChanged]);

  /** The gateway may have taken the money while our confirmation was lost (closed tab, bad network): ask the server for a while. */
  const confirmLater = useCallback(async (paymentId) => {
    setPhase('checking'); setMessage('Confirming your payment…');
    for (let i = 0; i < 15; i++) {
      await wait(3000);
      try {
        const s = await payApi.status(paymentId);
        if (s.status === 'captured') { await finish(paymentId); return; }
        if (s.status === 'failed') { setPhase('failed'); setMessage(s.failureReason || 'The payment did not go through.'); return; }
      } catch { /* keep trying */ }
    }
    setPhase('failed');
    setMessage('We could not confirm your payment yet. If money was deducted, it will be matched automatically within a few minutes — you do not need to pay again. Ask the staff if the bill still shows unpaid.');
    onChanged?.();
  }, [finish, onChanged]);

  const verifyWith = useCallback(async (a, paymentId, signature) => {
    setPhase('working'); setMessage('Verifying your payment…');
    try {
      await payApi.verify({ gatewayOrderId: a.gatewayOrderId, paymentId, signature });
      await finish(a.paymentId);
    } catch (e) {
      if (e?.response?.status === 400) { setPhase('failed'); setMessage(errorMessage(e)); onChanged?.(); } else await confirmLater(a.paymentId);
    }
  }, [confirmLater, finish, onChanged]);

  const reportFailure = useCallback(async (a, reason) => {
    try { await payApi.failed({ gatewayOrderId: a.gatewayOrderId, reason }); } catch { /* the server expires stale attempts anyway */ }
    setPhase('failed'); setMessage(reason || 'The payment did not go through.');
    onChanged?.();
  }, [onChanged]);

  const start = async () => {
    setPhase('working'); setMessage('Starting secure payment…');
    keyRef.current ??= crypto.randomUUID();
    try {
      const a = await payApi.intent({ orderIds: picked, amount }, keyRef.current);
      keyRef.current = null;
      setAttempt(a);
      if (a.provider === 'mock') { setPhase('test'); return; }
      const Razorpay = await loadCheckout();
      const rz = new Razorpay({
        key: a.keyId, order_id: a.gatewayOrderId, amount: a.amount, currency: a.currency, name: a.name, description: a.description,
        theme: { color: '#f97316' },
        handler: (r) => verifyWith(a, r.razorpay_payment_id, r.razorpay_signature),
        modal: { ondismiss: () => { setPhase((p) => (p === 'working' ? 'choose' : p)); setMessage(''); }, escape: true, confirm_close: true },
      });
      rz.on('payment.failed', (r) => reportFailure(a, r?.error?.description));
      setMessage('Complete the payment in the secure window…');
      rz.open();
    } catch (e) {
      keyRef.current = null;
      setPhase('choose'); setMessage('');
      toast.error(errorMessage(e, 'Could not start the payment. Please try again.'));
    }
  };

  const testPay = async (outcome) => {
    setPhase('working'); setMessage(outcome === 'success' ? 'Processing test payment…' : 'Declining…');
    try {
      const r = await payApi.mockComplete({ paymentId: attempt.paymentId, outcome });
      if (r.outcome === 'failure') await reportFailure(attempt, r.reason);
      else await verifyWith(attempt, r.paymentId, r.signature);
    } catch (e) { setPhase('failed'); setMessage(errorMessage(e)); }
  };

  const openInvoice = async (id) => {
    const w = window.open('', '_blank');
    try { const url = await payApi.invoiceUrl(id); if (w) w.location.href = url; else window.location.href = url; } catch (e) { w?.close(); toast.error(errorMessage(e, 'Could not open the bill')); }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/50" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => phase !== 'working' && onClose()}>
          <motion.div role="dialog" aria-modal="true" aria-label="Pay online" onClick={(e) => e.stopPropagation()}
            className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-2xl bg-white shadow-xl dark:bg-neutral-900" initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', damping: 30, stiffness: 320 }}>
            <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3 dark:border-neutral-800">
              <h2 className="flex items-center gap-2 text-base font-semibold"><CreditCard size={18} className="text-brand-500" />Pay online</h2>
              <button onClick={onClose} aria-label="Close" disabled={phase === 'working'} className="rounded-full p-1.5 hover:bg-neutral-100 disabled:opacity-40 dark:hover:bg-neutral-800"><X size={18} /></button>
            </div>

            <div className="flex-1 overflow-y-auto px-4 py-4">
              {phase === 'done' && (
                <div className="py-8 text-center" role="status">
                  <CheckCircle2 className="mx-auto mb-3 text-green-600" size={48} />
                  <p className="text-lg font-semibold">Payment received</p>
                  <p className="mt-1 text-sm text-neutral-500">Thank you! {bill?.outstanding > 0 ? `${money(bill.outstanding)} is still due on the bill.` : 'Your bill is paid.'}</p>
                  {(bill?.invoices || []).filter((i) => i.type === 'invoice').slice(-1).map((i) => (
                    <Button key={i._id} variant="outline" className="mt-4" onClick={() => openInvoice(i._id)}><FileText size={16} />View bill {i.invoiceNo}</Button>
                  ))}
                </div>
              )}

              {phase === 'failed' && (
                <div className="py-6 text-center" role="alert">
                  <XCircle className="mx-auto mb-3 text-red-600" size={44} />
                  <p className="font-semibold">Payment not completed</p>
                  <p className="mx-auto mt-1 max-w-xs text-sm text-neutral-600 dark:text-neutral-400">{message}</p>
                  <Button className="mt-4" onClick={() => { setPhase('choose'); setMessage(''); }}>Try again</Button>
                </div>
              )}

              {(phase === 'working' || phase === 'checking') && (
                <div className="py-12 text-center" role="status" aria-live="polite">
                  <Loader2 className="mx-auto mb-3 animate-spin text-brand-500" size={36} />
                  <p className="text-sm text-neutral-600 dark:text-neutral-300">{message}</p>
                  {phase === 'checking' && <p className="mt-2 text-xs text-neutral-500">Please keep this page open. Do not pay again.</p>}
                </div>
              )}

              {phase === 'test' && attempt && (
                <div className="rounded-xl border-2 border-dashed border-amber-400 bg-amber-50 p-4 text-center dark:bg-amber-900/10">
                  <FlaskConical className="mx-auto mb-2 text-amber-600" />
                  <p className="text-sm font-semibold">Test gateway — no real money moves</p>
                  <p className="mt-1 text-xs text-neutral-600 dark:text-neutral-400">This stands in for Razorpay Checkout while the restaurant has not added its payment keys.</p>
                  <p className="my-3 text-2xl font-bold tabular-nums">{money(attempt.amount)}</p>
                  <div className="flex gap-2"><Button className="flex-1" onClick={() => testPay('success')}>Pay (simulated)</Button><Button variant="outline" className="flex-1" onClick={() => testPay('failure')}>Decline</Button></div>
                </div>
              )}

              {phase === 'choose' && (
                <>
                  {owing.length === 0 ? (
                    <p className="py-10 text-center text-sm text-neutral-500">Nothing is due right now.</p>
                  ) : (
                    <>
                      <p className="mb-2 text-sm font-semibold">Orders to pay</p>
                      <ul className="space-y-2">
                        {owing.map((o) => (
                          <li key={o._id}>
                            <label className={cn('flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-2.5 text-sm', picked.includes(o._id) ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10' : 'border-neutral-200 dark:border-neutral-700')}>
                              <input type="checkbox" className="accent-orange-500" checked={picked.includes(o._id)} onChange={() => setPicked((p) => (p.includes(o._id) ? p.filter((x) => x !== o._id) : [...p, o._id]))} />
                              <span className="flex-1">Order #{o.orderNo}{o.paid > 0 && <span className="block text-xs text-neutral-500">{money(o.paid)} already paid</span>}</span>
                              <span className="font-semibold tabular-nums">{money(o.outstanding)}</span>
                            </label>
                          </li>
                        ))}
                      </ul>

                      <p className="mb-2 mt-4 text-sm font-semibold">How much?</p>
                      <div className="grid grid-cols-3 gap-2 text-sm" role="radiogroup" aria-label="Amount">
                        {[['full', 'Everything'], ['split', 'Split equally'], ['custom', 'Other amount']].map(([k, label]) => (
                          <button key={k} role="radio" aria-checked={mode === k} onClick={() => setMode(k)} className={cn('rounded-lg border px-2 py-2', mode === k ? 'border-brand-500 bg-brand-50 font-semibold dark:bg-brand-500/10' : 'border-neutral-200 dark:border-neutral-700')}>{label}</button>
                        ))}
                      </div>
                      {mode === 'split' && (
                        <div className="mt-3 flex items-center justify-between rounded-lg bg-neutral-50 p-3 text-sm dark:bg-neutral-800/50">
                          <span>Split between</span>
                          <span className="inline-flex items-center rounded-lg border border-neutral-300 dark:border-neutral-700">
                            <button aria-label="Fewer people" className="grid h-9 w-9 place-items-center disabled:opacity-40" disabled={people <= 2} onClick={() => setPeople((n) => n - 1)}><Minus size={16} /></button>
                            <span className="w-10 text-center font-semibold tabular-nums">{people}</span>
                            <button aria-label="More people" className="grid h-9 w-9 place-items-center disabled:opacity-40" disabled={people >= 20} onClick={() => setPeople((n) => n + 1)}><Plus size={16} /></button>
                          </span>
                        </div>
                      )}
                      {mode === 'split' && <p className="mt-2 text-xs text-neutral-500">Each person pays their share, one after another from their own phone. Your share is {money(amount)}; the rest stays on the bill.</p>}
                      {mode === 'custom' && (
                        <div className="mt-3">
                          <label htmlFor="amt" className="text-xs font-medium text-neutral-500">Amount in ₹</label>
                          <Input id="amt" inputMode="decimal" placeholder={`up to ${(balance / 100).toFixed(2)}`} value={custom} onChange={(e) => setCustom(e.target.value.replace(/[^\d.]/g, '').replace(/(\.\d{0,2}).*/, '$1'))} />
                          {problem && <p role="alert" className="mt-1 text-xs text-red-600">{problem}</p>}
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </div>

            {phase === 'choose' && owing.length > 0 && (
              <div className="border-t border-neutral-200 p-3 dark:border-neutral-800">
                <Button size="lg" className="w-full" disabled={!valid} onClick={start}>Pay {valid ? money(amount) : ''}</Button>
                <p className="mt-2 flex items-center justify-center gap-1 text-xs text-neutral-500"><ShieldCheck size={13} />UPI, cards and net banking · secured by Razorpay · card details never reach this restaurant</p>
              </div>
            )}
            {phase === 'done' && <div className="border-t border-neutral-200 p-3 dark:border-neutral-800"><Button size="lg" className="w-full" onClick={onClose}>Done</Button></div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
