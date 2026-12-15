import { useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Pencil, Plus, Search, Wallet, XCircle } from 'lucide-react';
import { EXPENSE_CATEGORIES, EXPENSE_CATEGORY_LABELS } from '@rms/shared';
import { expensesApi } from '@/services/api';
import { useBranch } from '@/features/branch/BranchContext';
import { errorMessage } from '@/utils/errors';
import { money } from '@/utils/customerFormat';
import { paiseToRupees, rupeesToPaise } from '@/utils/money';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { addDays, fmtDate, today } from '@/components/ui/tabs';
import { BranchPicker, DateRange, useApi } from '@/features/analytics/common';
import { RankedBars } from '@/features/analytics/charts';

const METHODS = [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['bank', 'Bank transfer'], ['cheque', 'Cheque'], ['other', 'Other']];
const SOURCE = { manual: null, salary: 'Salary payment', purchase: 'Purchase order' };

function ExpenseDialog({ open, expense, defaultBranch, onClose, onSaved }) {
  const { activeBranches = [] } = useBranch();
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    setF(expense
      ? { branch: expense.branch, category: expense.category, title: expense.title || '', vendor: expense.vendor || '', note: expense.note || '', amount: paiseToRupees(expense.amount), date: new Date(expense.date).toLocaleDateString('en-CA'), paymentMethod: expense.paymentMethod || '' }
      : { branch: defaultBranch, category: 'other', title: '', vendor: '', note: '', amount: '', date: today(), paymentMethod: 'cash' });
  }, [open, expense, defaultBranch]);
  if (!open || !f) return null;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const amount = rupeesToPaise(f.amount);
  const valid = f.title.trim().length >= 2 && amount >= 1 && f.date;
  const save = async () => {
    setBusy(true);
    try {
      const body = { category: f.category, title: f.title.trim(), vendor: f.vendor.trim() || undefined, note: f.note.trim() || undefined, amount, date: f.date, paymentMethod: f.paymentMethod || undefined };
      if (expense) await expensesApi.update(expense._id, body); else await expensesApi.create({ ...body, branch: f.branch });
      toast.success(expense ? 'Expense updated' : 'Expense added'); onSaved(); onClose();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title={expense ? 'Edit expense' : 'Add expense'} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!valid} onClick={save}>{expense ? 'Save' : 'Add expense'}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="What was it for" htmlFor="ex-title"><Input id="ex-title" value={f.title} maxLength={120} onChange={set('title')} placeholder="December rent" /></Field>
        <Field label="Category" htmlFor="ex-cat"><Select id="ex-cat" value={f.category} onChange={set('category')}>{EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{EXPENSE_CATEGORY_LABELS[c]}</option>)}</Select></Field>
        <Field label="Amount (₹)" htmlFor="ex-amt"><Input id="ex-amt" inputMode="decimal" value={f.amount} onChange={set('amount')} placeholder="0.00" /></Field>
        <Field label="Date" htmlFor="ex-date"><Input id="ex-date" type="date" max={today()} value={f.date} onChange={set('date')} /></Field>
        <Field label="Paid by" htmlFor="ex-m"><Select id="ex-m" value={f.paymentMethod} onChange={set('paymentMethod')}><option value="">Not recorded</option>{METHODS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        <Field label="Vendor (optional)" htmlFor="ex-v"><Input id="ex-v" value={f.vendor} maxLength={80} onChange={set('vendor')} /></Field>
        {!expense && activeBranches.length > 1 && <Field label="Branch" htmlFor="ex-b"><Select id="ex-b" value={f.branch} onChange={set('branch')}>{activeBranches.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}</Select></Field>}
        <div className="sm:col-span-2"><Field label="Note (optional)" htmlFor="ex-n"><Input id="ex-n" value={f.note} maxLength={300} onChange={set('note')} /></Field></div>
      </div>
    </Dialog>
  );
}

export default function Expenses() {
  const { branch: current } = useBranch();
  const [range, setRange] = useState({ from: addDays(today(), -29), to: today() });
  const [branch, setBranch] = useState('all');
  const [category, setCategory] = useState('');
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [voided, setVoided] = useState(false);
  const [page, setPage] = useState(1);
  const [dlg, setDlg] = useState(null); // { expense? }
  const [cancel, setCancel] = useState(null);
  useEffect(() => { const t = setTimeout(() => { setQ(search); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);
  const params = useMemo(() => ({ ...range, branch, category: category || undefined, search: q || undefined, includeVoided: voided ? 'true' : undefined, page, limit: 15 }), [range, branch, category, q, voided, page]);
  const { data, error, reload } = useApi(() => expensesApi.list(params), [params]);
  const { activeBranches = [] } = useBranch();
  const bname = (id) => activeBranches.find((b) => b._id === id)?.name || '';

  const doCancel = async () => {
    try { await expensesApi.void(cancel.e._id, cancel.reason.trim()); toast.success('Expense cancelled'); setCancel(null); reload(); } catch (e) { toast.error(errorMessage(e)); }
  };
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-bold">Expenses</h1><p className="text-sm text-neutral-500">Rent, electricity, supplies and more. Salary payments and received purchase orders are added here automatically.</p></div>
        <Button onClick={() => setDlg({})}><Plus className="h-4 w-4" /> Add expense</Button>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <DateRange value={range} onChange={(r) => { setRange(r); setPage(1); }} />
        <BranchPicker value={branch} onChange={(v) => { setBranch(v); setPage(1); }} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-neutral-400" aria-hidden /><Input aria-label="Search expenses" className="w-60 pl-9" placeholder="Description or vendor" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Select aria-label="Category" className="w-44" value={category} onChange={(e) => { setCategory(e.target.value); setPage(1); }}><option value="">All categories</option>{EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{EXPENSE_CATEGORY_LABELS[c]}</option>)}</Select>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={voided} onChange={(e) => setVoided(e.target.checked)} /> Show cancelled</label>
      </div>

      {error ? <ErrorState message={error} onRetry={reload} /> : !data ? <Skeleton className="h-64" /> : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_300px]">
          <div className="min-w-0 space-y-3">
            {data.items.length === 0 ? <EmptyState icon={Wallet} title="No expenses in this period" description="Add rent, utility bills and other costs so profit reports are accurate." /> : (
              <Card className="overflow-x-auto">
                <table className="w-full min-w-[640px] text-sm">
                  <thead><tr className="border-b text-left text-xs text-neutral-500 dark:border-neutral-800"><th className="p-3">Date</th><th className="p-3">Description</th><th className="p-3">Category</th>{activeBranches.length > 1 && <th className="p-3">Branch</th>}<th className="p-3 text-right">Amount</th><th className="p-3" /></tr></thead>
                  <tbody>{data.items.map((e) => (
                    <tr key={e._id} className={`border-b last:border-0 dark:border-neutral-800 ${e.voidedAt ? 'opacity-60' : ''}`}>
                      <td className="p-3 whitespace-nowrap">{fmtDate(e.date)}</td>
                      <td className="p-3"><p className={e.voidedAt ? 'line-through' : 'font-medium'}>{e.title}</p><p className="text-xs text-neutral-500">{[e.vendor, SOURCE[e.source], e.voidedAt && `Cancelled: ${e.voidReason}`].filter(Boolean).join(' · ')}</p></td>
                      <td className="p-3"><Badge>{EXPENSE_CATEGORY_LABELS[e.category] || e.category}</Badge></td>
                      {activeBranches.length > 1 && <td className="p-3">{bname(e.branch)}</td>}
                      <td className="p-3 text-right tabular-nums">{money(e.amount)}</td>
                      <td className="p-3 text-right whitespace-nowrap">{e.editable && <><Button size="icon" variant="ghost" aria-label="Edit expense" onClick={() => setDlg({ expense: e })}><Pencil className="h-4 w-4" /></Button><Button size="icon" variant="ghost" aria-label="Cancel expense" onClick={() => setCancel({ e, reason: '' })}><XCircle className="h-4 w-4 text-red-600" /></Button></>}</td>
                    </tr>))}</tbody>
                </table>
              </Card>
            )}
            {data.meta.pages > 1 && <div className="flex items-center justify-center gap-3 text-sm"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span>Page {page} of {data.meta.pages}</span><Button size="sm" variant="outline" disabled={page >= data.meta.pages} onClick={() => setPage(page + 1)}>Next</Button></div>}
          </div>
          <Card className="viz h-fit p-4">
            <p className="text-xs text-neutral-500">Total for this selection</p>
            <p className="text-2xl font-bold tabular-nums">{money(data.summary.total)}</p>
            <p className="mb-3 text-xs text-neutral-500">{data.summary.count} expense{data.summary.count === 1 ? '' : 's'}, cancelled ones not counted</p>
            <RankedBars rows={data.summary.byCategory.map((c) => ({ ...c, name: EXPENSE_CATEGORY_LABELS[c.category] || c.category }))} labelKey="name" valueKey="amount" color="var(--viz-2)" empty="No spending." />
          </Card>
        </div>
      )}

      <ExpenseDialog open={!!dlg} expense={dlg?.expense} defaultBranch={current?._id} onClose={() => setDlg(null)} onSaved={reload} />
      <Dialog open={!!cancel} onClose={() => setCancel(null)} title="Cancel this expense?" footer={<><Button variant="outline" onClick={() => setCancel(null)}>Keep it</Button><Button variant="danger" disabled={(cancel?.reason || '').trim().length < 3} onClick={doCancel}>Cancel expense</Button></>}>
        {cancel && <div className="space-y-3"><p className="text-sm">{cancel.e.title} · {money(cancel.e.amount)} will no longer count in reports. The record is kept for the audit trail.</p><Field label="Reason" htmlFor="cx-why"><Input id="cx-why" maxLength={200} value={cancel.reason} onChange={(e) => setCancel({ ...cancel, reason: e.target.value })} placeholder="Entered twice" /></Field></div>}
      </Dialog>
    </div>
  );
}
