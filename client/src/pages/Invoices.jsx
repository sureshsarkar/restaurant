import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Copy, Download, FileText, Link2Off, Mail, MessageCircle, Printer, Search } from 'lucide-react';
import { PERMISSIONS as P } from '@rms/shared';
import { downloadBlob, invoicesApi, openBlob } from '@/services/api';
import { useBranch } from '@/features/branch/BranchContext';
import { useAuth } from '@/hooks/useAuth';
import { errorMessage } from '@/utils/errors';
import { money } from '@/utils/customerFormat';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';

const when = (d) => new Date(d).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const PAY_TONE = { paid: 'green', partial: 'brand', unpaid: 'neutral', refunded: 'red', partially_refunded: 'brand' };
const bp = (n) => `${(n / 100).toString()}%`;

function InvoiceDialog({ id, onClose, onChanged }) {
  const { can } = useAuth();
  const [inv, setInv] = useState(null);
  const [format, setFormat] = useState(() => localStorage.getItem('rms-receipt-width') || '80mm');
  const [email, setEmail] = useState('');
  const [share, setShare] = useState(null);
  const [busy, setBusy] = useState('');
  useEffect(() => { setInv(null); setShare(null); setEmail(''); if (!id) return; invoicesApi.get(id).then((d) => { setInv(d); setEmail(d.customerEmail || ''); }).catch((e) => { toast.error(errorMessage(e)); onClose(); }); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = (name, fn) => async () => { setBusy(name); try { await fn(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(''); } };
  const sendMail = run('mail', async () => { const r = await invoicesApi.email(id, email.trim() || undefined); toast.success(`Sent to ${r.to}`); onChanged?.(); });
  const doShare = run('share', async () => setShare(await invoicesApi.share(id)));
  const revoke = run('revoke', async () => { await invoicesApi.unshare(id); setShare(null); toast.success('Link disabled - the old link no longer works'); });
  const copy = async () => { try { await navigator.clipboard.writeText(share.url); toast.success('Link copied'); } catch { toast.error('Copy failed - select the link and copy it manually'); } };
  const isCn = inv?.type === 'credit_note';

  return (
    <Dialog open={!!id} onClose={onClose} wide title={inv ? `${isCn ? 'Credit note' : 'Invoice'} ${inv.invoiceNo}` : 'Invoice'}>
      {!inv ? <Skeleton className="h-64" /> : (
        <div className="space-y-4 text-sm">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div><p className="font-semibold">{inv.seller?.name}</p><p className="text-xs text-neutral-500">{when(inv.createdAt)} · {inv.orderNos?.map((n) => `#${n}`).join(', ')}{inv.tableNumber ? ` · Table ${inv.tableNumber}` : ''}</p>{(inv.customerName || inv.customerPhone) && <p className="text-xs text-neutral-500">{[inv.customerName, inv.customerPhone].filter(Boolean).join(' · ')}</p>}</div>
            {inv.payment && <Badge tone={PAY_TONE[inv.payment.status]}>{inv.payment.status.replace('_', ' ')}</Badge>}
          </div>
          <table className="w-full">
            <thead className="text-left text-xs uppercase text-neutral-500"><tr><th className="py-1">Item</th><th className="text-right">Qty</th><th className="text-right">Rate</th><th className="text-right">Amount</th></tr></thead>
            <tbody>{inv.lines.map((l, i) => <tr key={i} className="border-t border-neutral-100 dark:border-neutral-800"><td className="py-1.5">{l.name}{l.detail && <span className="block text-xs text-neutral-500">{l.detail}</span>}</td><td className="text-right">{l.quantity}</td><td className="text-right tabular-nums">{money(l.unitPrice)}</td><td className="text-right tabular-nums">{money(l.lineTotal)}</td></tr>)}</tbody>
          </table>
          <dl className="ml-auto w-full max-w-xs space-y-0.5">
            <div className="flex justify-between"><dt>Subtotal</dt><dd className="tabular-nums">{money(inv.subtotal)}</dd></div>
            {inv.discount > 0 && <div className="flex justify-between text-green-700"><dt>Discount{inv.couponCode ? ` (${inv.couponCode})` : ''}</dt><dd className="tabular-nums">−{money(inv.discount)}</dd></div>}
            {inv.taxes.map((t) => <div key={t.name + t.rateBp} className="flex justify-between text-neutral-600 dark:text-neutral-400"><dt>{t.name} @ {bp(t.rateBp)}</dt><dd className="tabular-nums">{money(t.amount)}</dd></div>)}
            {inv.tip > 0 && <div className="flex justify-between"><dt>Tip</dt><dd className="tabular-nums">{money(inv.tip)}</dd></div>}
            <div className="flex justify-between border-t border-neutral-300 pt-1 text-base font-bold dark:border-neutral-700"><dt>{isCn ? 'Refunded' : 'Total'}</dt><dd className="tabular-nums">{money(inv.grandTotal)}</dd></div>
          </dl>
          {inv.payment && (
            <div className="rounded-lg bg-neutral-50 p-3 dark:bg-neutral-800/50">
              {inv.payment.payments.map((p) => <p key={p._id} className="flex justify-between"><span>{p.method}{p.reference && <span className="text-xs text-neutral-500"> · ref {p.reference}</span>}</span><span className="tabular-nums">{money(p.amount)}</span></p>)}
              {inv.payment.payments.length === 0 && <p className="text-neutral-500">No payment received yet.</p>}
              {inv.payment.due > 0 && <p className="mt-1 flex justify-between font-semibold"><span>Balance due</span><span className="tabular-nums">{money(inv.payment.due)}</span></p>}
              {inv.payment.refunded > 0 && <p className="mt-1 flex justify-between text-red-600"><span>Refunded</span><span className="tabular-nums">−{money(inv.payment.refunded)}</span></p>}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2 border-t border-neutral-200 pt-3 dark:border-neutral-800">
            <Select className="h-9 w-28" aria-label="Paper size" value={format} onChange={(e) => { setFormat(e.target.value); localStorage.setItem('rms-receipt-width', e.target.value); }}><option value="80mm">80 mm</option><option value="58mm">58 mm</option><option value="a4">A4</option></Select>
            <Button size="sm" onClick={run('print', () => openBlob(invoicesApi.pdfPath(id), { format }))} loading={busy === 'print'}><Printer size={14} />Print</Button>
            <Button size="sm" variant="outline" onClick={run('dl', () => downloadBlob(invoicesApi.pdfPath(id), `${inv.invoiceNo}.pdf`, { format, download: 1 }))} loading={busy === 'dl'}><Download size={14} />Download PDF</Button>
          </div>

          {can(P.INVOICES_MANAGE) && (
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5"><label htmlFor="em" className="text-xs font-medium text-neutral-500">Email this {isCn ? 'credit note' : 'invoice'}</label>
                <div className="flex gap-2"><Input id="em" type="email" placeholder="customer@example.com" value={email} onChange={(e) => setEmail(e.target.value)} /><Button size="sm" className="h-10" loading={busy === 'mail'} disabled={!email.includes('@')} onClick={sendMail}><Mail size={14} />Send</Button></div>
                {inv.emailedTo?.length > 0 && <p className="text-xs text-neutral-500">Sent to {inv.emailedTo.join(', ')}</p>}</div>
              <div className="space-y-1.5"><p className="text-xs font-medium text-neutral-500">Share by link / WhatsApp</p>
                {!share ? <Button size="sm" variant="outline" loading={busy === 'share'} onClick={doShare}><MessageCircle size={14} />Create share link</Button> : (
                  <div className="space-y-1.5">
                    <div className="flex gap-1"><Input readOnly value={share.url} aria-label="Share link" onFocus={(e) => e.target.select()} /><Button size="icon" variant="outline" className="h-10 w-10" aria-label="Copy link" onClick={copy}><Copy size={14} /></Button></div>
                    <div className="flex flex-wrap gap-2">
                      {share.hasPhone ? <Button size="sm" asChild><a href={share.whatsappUrl} target="_blank" rel="noreferrer"><MessageCircle size={14} />Send on WhatsApp</a></Button> : <span className="text-xs text-neutral-500">No customer mobile number on this bill.</span>}
                      <Button size="sm" variant="ghost" loading={busy === 'revoke'} onClick={revoke}><Link2Off size={14} />Disable link</Button>
                    </div>
                  </div>)}
              </div>
            </div>
          )}
        </div>
      )}
    </Dialog>
  );
}

export default function Invoices() {
  const { branch } = useBranch();
  const [q, setQ] = useState('');
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [openId, setOpenId] = useState(null);

  const load = useCallback(async () => {
    if (!branch) return;
    try { setData(await invoicesApi.list({ branch: branch._id, q: q.trim() || undefined, type: type || undefined, page, limit: 20 })); setError(null); } catch (e) { setError(errorMessage(e)); }
  }, [branch, q, type, page]);
  useEffect(() => { const t = setTimeout(load, q ? 300 : 0); return () => clearTimeout(t); }, [load, q]);

  return (
    <div className="space-y-4">
      <div><h1 className="text-xl font-bold">Invoices</h1><p className="text-sm text-neutral-500">{branch?.name} · tax invoices and credit notes, newest first</p></div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-xs"><Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" /><Input className="pl-9" placeholder="Invoice no. or customer" aria-label="Search invoices" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} /></div>
        {[['', 'All'], ['invoice', 'Invoices'], ['credit_note', 'Credit notes']].map(([v, l]) => (
          <button key={v} onClick={() => { setType(v); setPage(1); }} aria-pressed={type === v} className={`rounded-full px-3 py-1 text-sm ${type === v ? 'bg-brand-500 text-white' : 'bg-neutral-100 dark:bg-neutral-800'}`}>{l}</button>
        ))}
      </div>
      {error && !data && <ErrorState message={error} onRetry={load} />}
      {!data && !error && <Skeleton className="h-64" />}
      {data?.items.length === 0 && <EmptyState icon={FileText} title="No invoices found" description="An invoice is created automatically when an order is fully paid, or from Billing." />}
      {data?.items.length > 0 && (
        <Card className="overflow-x-auto"><table className="w-full min-w-[560px] text-sm">
          <thead className="text-left text-xs uppercase text-neutral-500"><tr><th className="p-3">No.</th><th>Date</th><th>Orders</th><th>Customer</th><th className="pr-3 text-right">Total</th></tr></thead>
          <tbody>{data.items.map((i) => (
            <tr key={i._id} tabIndex={0} onClick={() => setOpenId(i._id)} onKeyDown={(e) => e.key === 'Enter' && setOpenId(i._id)} className="cursor-pointer border-t border-neutral-100 hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-800/40">
              <td className="p-3 font-medium">{i.invoiceNo} {i.type === 'credit_note' && <Badge tone="red">credit note</Badge>}</td><td className="whitespace-nowrap">{when(i.createdAt)}</td>
              <td>{i.orderNos?.map((n) => `#${n}`).join(', ')}{i.tableNumber ? ` · T${i.tableNumber}` : ''}</td><td>{i.customerName || '—'}</td>
              <td className="pr-3 text-right tabular-nums">{i.type === 'credit_note' ? '−' : ''}{money(i.grandTotal)}</td>
            </tr>))}</tbody>
        </table></Card>
      )}
      {data?.meta?.pages > 1 && <div className="flex items-center justify-center gap-3 text-sm"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span>Page {data.meta.page} of {data.meta.pages}</span><Button size="sm" variant="outline" disabled={page >= data.meta.pages} onClick={() => setPage(page + 1)}>Next</Button></div>}
      <InvoiceDialog id={openId} onClose={() => setOpenId(null)} onChanged={load} />
    </div>
  );
}
