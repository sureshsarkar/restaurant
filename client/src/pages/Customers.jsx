import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Eye, EyeOff, Gift, Search, Star, Trash2, Users } from 'lucide-react';
import { PERMISSIONS as P } from '@rms/shared';
import { customersApi } from '@/services/api';
import { useBranch } from '@/features/branch/BranchContext';
import { useAuth } from '@/hooks/useAuth';
import { errorMessage } from '@/utils/errors';
import { money } from '@/utils/customerFormat';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { Tabs, addDays, fmtDate, fmtDateTime, today } from '@/components/ui/tabs';

const TIER = { none: ['neutral', 'Guest'], silver: ['neutral', 'Silver'], gold: ['brand', 'Gold'], platinum: ['green', 'Platinum'] };
const LEDGER = { earn: 'Earned', redeem: 'Redeemed', restore: 'Returned', adjust: 'Adjusted', birthday: 'Birthday bonus' };

function useLoad(fn, deps) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async () => { try { setData(await fn()); setError(null); } catch (e) { setError(errorMessage(e)); } }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setData(null); load(); }, [load]);
  return { data, error, reload: load };
}
const Loading = () => <div className="space-y-2">{[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div>;
const Stars = ({ n }) => <span aria-label={`${n} out of 5`} className="whitespace-nowrap text-amber-500">{'★'.repeat(n)}<span className="text-neutral-300">{'★'.repeat(5 - n)}</span></span>;

// ---------------------------------------------------------------------------------------------
function CustomerDialog({ id, canManage, isOwner, isManager, onClose, onChanged }) {
  const { data, error, reload } = useLoad(() => (id ? customersApi.detail(id) : null), [id]);
  const [f, setF] = useState(null);
  const [pts, setPts] = useState({ points: '', reason: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (data) setF({ name: data.customer.name || '', email: data.customer.email || '', birthday: data.customer.birthday ? data.customer.birthday.slice(0, 10) : '', marketingConsent: !!data.customer.marketingConsent, discountPercent: String(data.customer.customDiscountPercent || 0) });
  }, [data]);
  if (!id) return null;
  const save = async () => {
    setBusy(true);
    try {
      const body = { name: f.name.trim() || undefined, email: f.email.trim(), birthday: f.birthday || null, marketingConsent: f.marketingConsent };
      if (isManager) body.discountPercent = Number(f.discountPercent) || 0;
      await customersApi.update(id, body); toast.success('Customer saved'); onChanged(); reload();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const adjust = async () => {
    setBusy(true);
    try { await customersApi.adjustPoints(id, { points: parseInt(pts.points, 10), reason: pts.reason.trim() }); toast.success('Points updated'); setPts({ points: '', reason: '' }); onChanged(); reload(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const forget = async () => {
    if (!window.confirm('Permanently delete this customer\'s personal details (name, phone, email, birthday) from every record? This cannot be undone.')) return;
    setBusy(true);
    try { await customersApi.forget(id); toast.success('Personal data deleted'); onChanged(); onClose(); } catch (e) { toast.error(errorMessage(e)); setBusy(false); }
  };
  const c = data?.customer;
  return (
    <Dialog open wide onClose={onClose} title={c ? c.name || c.phone : 'Customer'} footer={<>{isOwner && c && <Button variant="ghost" className="mr-auto text-red-600" disabled={busy} onClick={forget}><Trash2 className="h-4 w-4" /> Delete personal data</Button>}<Button variant="outline" onClick={onClose}>Close</Button>{canManage && <Button loading={busy} disabled={!f} onClick={save}>Save</Button>}</>}>
      {error ? <ErrorState message={error} onRetry={reload} /> : !data || !f ? <Loading /> : (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-4">
            {[['Points', c.points], ['Worth', money(c.pointsValue)], ['Visits', c.totalOrders], ['Spent', money(c.totalSpent)]].map(([l, v]) => <Card key={l} className="p-3"><p className="text-xs text-neutral-500">{l}</p><p className="text-lg font-bold">{v}</p></Card>)}
          </div>
          <p className="flex flex-wrap items-center gap-2 text-sm"><Badge tone={TIER[c.tier][0]}>{TIER[c.tier][1]}</Badge>{c.discountPercent > 0 && <span className="text-green-700 dark:text-green-400">{c.discountPercent}% member discount</span>}<span className="text-neutral-500">{c.phone} · last visit {fmtDate(c.lastVisitAt)}</span></p>
          {canManage && (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Name" htmlFor="c-name"><Input id="c-name" value={f.name} maxLength={80} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
              <Field label="Email" htmlFor="c-mail"><Input id="c-mail" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
              <Field label="Birthday" htmlFor="c-bday" hint="For the birthday bonus"><Input id="c-bday" type="date" max={today()} value={f.birthday} onChange={(e) => setF({ ...f, birthday: e.target.value })} /></Field>
              {isManager && <Field label="Own discount (%)" htmlFor="c-disc" hint="Applied at the counter for this customer"><Input id="c-disc" inputMode="decimal" value={f.discountPercent} onChange={(e) => setF({ ...f, discountPercent: e.target.value })} /></Field>}
              <label className="flex items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" checked={f.marketingConsent} onChange={(e) => setF({ ...f, marketingConsent: e.target.checked })} /> Agreed to receive offers and messages</label>
            </div>
          )}
          {isManager && (
            <div className="rounded-lg border border-dashed p-3 dark:border-neutral-700">
              <p className="mb-2 flex items-center gap-1.5 text-sm font-medium"><Gift className="h-4 w-4 text-brand-600" aria-hidden /> Add or remove points</p>
              <div className="grid grid-cols-[110px_1fr_auto] gap-2"><Input aria-label="Points (negative to remove)" inputMode="numeric" placeholder="e.g. 50 or -20" value={pts.points} onChange={(e) => setPts({ ...pts, points: e.target.value.replace(/[^\d-]/g, '') })} /><Input aria-label="Reason" placeholder="Reason (required)" maxLength={200} value={pts.reason} onChange={(e) => setPts({ ...pts, reason: e.target.value })} /><Button variant="outline" loading={busy} disabled={!parseInt(pts.points, 10) || pts.reason.trim().length < 3} onClick={adjust}>Apply</Button></div>
            </div>
          )}
          <div className="grid gap-5 md:grid-cols-2">
            <div>
              <p className="mb-2 text-sm font-medium">Recent orders</p>
              {data.orders.length === 0 ? <p className="text-sm text-neutral-500">No orders yet.</p> : <ul className="max-h-56 divide-y overflow-auto text-sm dark:divide-neutral-800">{data.orders.map((o) => <li key={o._id} className="flex justify-between py-1.5"><span>#{o.orderNo} <span className="text-neutral-500">· {fmtDate(o.createdAt)}</span></span><span className="tabular-nums">{money(o.totals.grandTotal)}</span></li>)}</ul>}
              {data.favourites.length > 0 && <p className="mt-2 text-xs text-neutral-500">Favourites: {data.favourites.map((x) => `${x.name} ×${x.quantity}`).join(', ')}</p>}
            </div>
            <div>
              <p className="mb-2 text-sm font-medium">Points history</p>
              {data.loyalty.length === 0 ? <p className="text-sm text-neutral-500">No points yet.</p> : <ul className="max-h-56 divide-y overflow-auto text-sm dark:divide-neutral-800">{data.loyalty.map((l) => <li key={l._id} className="flex justify-between gap-2 py-1.5"><span>{LEDGER[l.type]} <span className="text-neutral-500">{l.note ? `· ${l.note}` : ''}</span></span><span className={l.points < 0 ? 'text-red-600' : 'text-green-700'}>{l.points > 0 ? '+' : ''}{l.points}</span></li>)}</ul>}
            </div>
          </div>
        </div>
      )}
    </Dialog>
  );
}

function CustomersTab({ canManage, isOwner, isManager }) {
  const [search, setSearch] = useState('');
  const [tier, setTier] = useState('');
  const [sort, setSort] = useState('recent');
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  useEffect(() => { const t = setTimeout(() => { setQ(search); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);
  const { data, error, reload } = useLoad(() => customersApi.list({ search: q || undefined, tier: tier || undefined, sort, page, limit: 20 }), [q, tier, sort, page]);
  const [open, setOpen] = useState(null);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative"><Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-neutral-400" aria-hidden /><Input aria-label="Search customers" className="w-64 pl-9" placeholder="Name, phone or email" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Select aria-label="Tier" className="w-36" value={tier} onChange={(e) => { setTier(e.target.value); setPage(1); }}><option value="">All tiers</option>{['silver', 'gold', 'platinum'].map((t) => <option key={t} value={t}>{TIER[t][1]}</option>)}</Select>
        <Select aria-label="Sort" className="w-44" value={sort} onChange={(e) => setSort(e.target.value)}><option value="recent">Recently visited</option><option value="spent">Highest spend</option><option value="orders">Most visits</option><option value="points">Most points</option></Select>
      </div>
      {error ? <ErrorState message={error} onRetry={reload} /> : !data ? <Loading /> : data.data.length === 0 ? <EmptyState icon={Users} title="No customers found" description="Customers appear when a phone number is given with an order. Nobody is required to register." /> : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead><tr className="border-b text-left text-xs text-neutral-500 dark:border-neutral-800"><th className="p-3">Customer</th><th className="p-3">Tier</th><th className="p-3 text-right">Visits</th><th className="p-3 text-right">Spent</th><th className="p-3 text-right">Points</th><th className="p-3">Last visit</th><th className="p-3" /></tr></thead>
            <tbody>{data.data.map((c) => (
              <tr key={c._id} className="border-b last:border-0 dark:border-neutral-800">
                <td className="p-3"><p className="font-medium">{c.name || 'Unnamed'}</p><p className="text-xs text-neutral-500">{c.phone}</p></td>
                <td className="p-3"><Badge tone={TIER[c.tier][0]}>{TIER[c.tier][1]}</Badge></td>
                <td className="p-3 text-right">{c.totalOrders}</td><td className="p-3 text-right tabular-nums">{money(c.totalSpent)}</td><td className="p-3 text-right">{c.points}</td>
                <td className="p-3 text-neutral-500">{fmtDate(c.lastVisitAt)}</td>
                <td className="p-3 text-right"><Button size="sm" variant="outline" onClick={() => setOpen(c._id)}>Open</Button></td>
              </tr>))}</tbody>
          </table>
        </Card>
      )}
      {data && data.meta.pages > 1 && <div className="flex items-center justify-center gap-3 text-sm"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span>Page {page} of {data.meta.pages}</span><Button size="sm" variant="outline" disabled={page >= data.meta.pages} onClick={() => setPage(page + 1)}>Next</Button></div>}
      <CustomerDialog id={open} canManage={canManage} isOwner={isOwner} isManager={isManager} onClose={() => setOpen(null)} onChanged={reload} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
function ReviewsTab({ canManage }) {
  const { branch } = useBranch();
  const [kind, setKind] = useState('order');
  const [rating, setRating] = useState('');
  const [page, setPage] = useState(1);
  const { data, error, reload } = useLoad(() => customersApi.reviews({ branch: branch?._id, kind, rating: rating || undefined, page, limit: 20 }), [branch?._id, kind, rating, page]);
  const toggle = async (r) => { try { await customersApi.setReviewVisible(r._id, !r.isVisible); toast.success(r.isVisible ? 'Review hidden' : 'Review shown'); reload(); } catch (e) { toast.error(errorMessage(e)); } };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="Kind" className="w-44" value={kind} onChange={(e) => { setKind(e.target.value); setPage(1); }}><option value="order">Visit ratings</option><option value="item">Dish ratings</option></Select>
        <Select aria-label="Stars" className="w-36" value={rating} onChange={(e) => { setRating(e.target.value); setPage(1); }}><option value="">Any rating</option>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} star{n > 1 ? 's' : ''}</option>)}</Select>
      </div>
      {data && data.summary.count > 0 && (
        <Card className="flex flex-wrap items-center gap-6 p-4">
          <div><p className="text-3xl font-bold">{data.summary.average}<span className="text-base font-normal text-neutral-500"> / 5</span></p><p className="text-xs text-neutral-500">{data.summary.count} rating{data.summary.count > 1 ? 's' : ''}</p></div>
          <div className="min-w-[200px] flex-1 space-y-1">{data.summary.distribution.map((d) => <div key={d.rating} className="flex items-center gap-2 text-xs"><span className="w-3">{d.rating}</span><div className="h-2 flex-1 overflow-hidden rounded-full bg-neutral-200 dark:bg-neutral-800"><div className="h-full bg-amber-400" style={{ width: `${(d.count / data.summary.count) * 100}%` }} /></div><span className="w-6 text-right text-neutral-500">{d.count}</span></div>)}</div>
        </Card>
      )}
      {error ? <ErrorState message={error} onRetry={reload} /> : !data ? <Loading /> : data.data.length === 0 ? <EmptyState icon={Star} title="No reviews yet" description="Guests can rate their visit and each dish from their phone once the food is served." /> : (
        <div className="space-y-2">{data.data.map((r) => (
          <Card key={r._id} className={`flex flex-wrap items-start gap-3 p-3 text-sm ${r.isVisible ? '' : 'opacity-60'}`}>
            <div className="min-w-0 flex-1"><p className="flex items-center gap-2"><Stars n={r.rating} />{r.menuItem && <b>{r.menuItem}</b>}{r.tableNumber != null && <span className="text-neutral-500">Table {r.tableNumber}</span>}{!r.isVisible && <Badge>Hidden</Badge>}</p>{r.comment && <p className="mt-1">{r.comment}</p>}<p className="mt-1 text-xs text-neutral-500">{r.orderNo && `Order #${r.orderNo} · `}{fmtDateTime(r.at)}</p></div>
            {canManage && <Button size="sm" variant="ghost" onClick={() => toggle(r)}>{r.isVisible ? <><EyeOff className="h-3.5 w-3.5" /> Hide</> : <><Eye className="h-3.5 w-3.5" /> Show</>}</Button>}
          </Card>))}</div>
      )}
      {data && data.meta.pages > 1 && <div className="flex items-center justify-center gap-3 text-sm"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span>Page {page} of {data.meta.pages}</span><Button size="sm" variant="outline" disabled={page >= data.meta.pages} onClick={() => setPage(page + 1)}>Next</Button></div>}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
function InsightsTab() {
  const [from, setFrom] = useState(addDays(today(), -29));
  const [to, setTo] = useState(today());
  const { data, error, reload } = useLoad(() => customersApi.analytics(from, to), [from, to]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2"><Input aria-label="From" type="date" className="w-44" max={to} value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /><span>to</span><Input aria-label="To" type="date" className="w-44" min={from} max={today()} value={to} onChange={(e) => e.target.value && setTo(e.target.value)} /></div>
      {error ? <ErrorState message={error} onRetry={reload} /> : !data ? <Loading /> : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[['Customers', data.customers], ['Repeat customers', `${data.repeatCustomers} (${data.repeatRate}%)`], ['New in period', data.newInPeriod], ['Visited in period', data.activeInPeriod], ['Orders per customer', data.avgOrdersPerCustomer], ['Spend per customer', money(data.avgSpendPerCustomer)], ['Points outstanding', data.pointsOutstanding], ['Points liability', money(data.pointsLiability)]].map(([l, v]) => <Card key={l} className="p-4"><p className="text-xs text-neutral-500">{l}</p><p className="text-xl font-bold">{v}</p></Card>)}
          </div>
          <div className="grid gap-4 lg:grid-cols-2">
            <Card className="p-4"><p className="mb-2 font-semibold">Membership tiers</p><ul className="divide-y text-sm dark:divide-neutral-800">{data.tiers.map((t) => <li key={t.name} className="flex justify-between py-1.5"><Badge tone={TIER[t.name][0]}>{TIER[t.name][1]}</Badge><span>{t.customers} customer{t.customers === 1 ? '' : 's'} · {money(t.spent)}</span></li>)}</ul></Card>
            <Card className="p-4"><p className="mb-2 font-semibold">Best customers</p>{data.top.length === 0 ? <p className="text-sm text-neutral-500">No paid orders yet.</p> : <ol className="divide-y text-sm dark:divide-neutral-800">{data.top.map((c, i) => <li key={c._id} className="flex justify-between gap-2 py-1.5"><span>{i + 1}. {c.name || c.phone}</span><span className="tabular-nums text-neutral-500">{c.orders} visit{c.orders > 1 ? 's' : ''} · {money(c.spent)}</span></li>)}</ol>}</Card>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
export default function Customers() {
  const { can, user } = useAuth();
  const [tab, setTab] = useState('customers');
  const manager = ['owner', 'manager', 'super_admin'].includes(user.role);
  return (
    <div className="space-y-5">
      <div><h1 className="text-2xl font-bold">Customers & loyalty</h1><p className="text-sm text-neutral-500">Guests are never required to register; they are remembered when they give a phone number.</p></div>
      <Tabs value={tab} onChange={setTab} tabs={[['customers', 'Customers'], ['reviews', 'Reviews'], ['insights', 'Insights']]} />
      {tab === 'customers' && <CustomersTab canManage={can(P.CUSTOMERS_MANAGE)} isOwner={['owner', 'super_admin'].includes(user.role)} isManager={manager} />}
      {tab === 'reviews' && <ReviewsTab canManage={can(P.CUSTOMERS_MANAGE)} />}
      {tab === 'insights' && <InsightsTab />}
    </div>
  );
}
