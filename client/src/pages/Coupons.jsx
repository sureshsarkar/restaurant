import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Pencil, Plus, Tag, Trash2 } from 'lucide-react';
import { couponsApi, menuApi } from '@/services/api';
import { useBranch } from '@/features/branch/BranchContext';
import { errorMessage } from '@/utils/errors';
import { paiseToRupees, rupeesToPaise } from '@/utils/money';
import { money } from '@/utils/customerFormat';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';

const KINDS = {
  percent: 'Percentage off', flat: 'Flat amount off', first_order: 'First-order discount', festival: 'Festival offer',
  happy_hour: 'Happy hour', bogo: 'Buy one get one', combo: 'Combo price',
};
const PERCENT_KINDS = ['percent', 'festival', 'first_order', 'happy_hour'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const toLocalInput = (d) => (d ? new Date(d).toISOString().slice(0, 16) : '');

const describe = (c) => {
  const off = PERCENT_KINDS.includes(c.kind) ? `${c.value}% off` : c.kind === 'flat' ? `${money(c.value)} off` : c.kind === 'combo' ? `Combo at ${money(c.value)}` : 'Buy one, get one free';
  return `${off}${c.minOrderValue ? ` · min ${money(c.minOrderValue)}` : ''}${c.maxDiscount ? ` · max ${money(c.maxDiscount)}` : ''}`;
};

function CouponDialog({ coupon, items, onClose, onSaved }) {
  const isNew = !coupon?._id;
  const [f, setF] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!coupon) { setF({}); return; }
    setF({
      code: coupon.code || '', kind: coupon.kind || 'percent', description: coupon.description || '',
      value: coupon.kind === 'flat' || coupon.kind === 'combo' ? String(paiseToRupees(coupon.value || 0)) : String(coupon.value ?? 10),
      minOrderValue: coupon.minOrderValue ? String(paiseToRupees(coupon.minOrderValue)) : '',
      maxDiscount: coupon.maxDiscount ? String(paiseToRupees(coupon.maxDiscount)) : '',
      validFrom: toLocalInput(coupon.validFrom), validTo: toLocalInput(coupon.validTo),
      usageLimit: coupon.usageLimit ?? '', perCustomerLimit: coupon.perCustomerLimit ?? '',
      startHour: coupon.happyHour?.startHour ?? 15, endHour: coupon.happyHour?.endHour ?? 18, days: coupon.happyHour?.days ?? [],
      buyItem: coupon.bogo?.buyItem || '', getItem: coupon.bogo?.getItem || '',
      comboItems: coupon.comboItems?.length ? coupon.comboItems.map((c) => ({ menuItem: c.menuItem, quantity: c.quantity })) : [{ menuItem: '', quantity: 1 }, { menuItem: '', quantity: 1 }],
      isActive: coupon.isActive ?? true,
    });
  }, [coupon]);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  const submit = async () => {
    const body = {
      description: f.description.trim() || KINDS[f.kind], kind: f.kind, isActive: f.isActive,
      value: PERCENT_KINDS.includes(f.kind) ? Number(f.value) : f.kind === 'bogo' ? 0 : rupeesToPaise(f.value),
      minOrderValue: f.minOrderValue ? rupeesToPaise(f.minOrderValue) : 0,
      maxDiscount: f.maxDiscount ? rupeesToPaise(f.maxDiscount) : null,
      validFrom: f.validFrom ? new Date(f.validFrom).toISOString() : null,
      validTo: f.validTo ? new Date(f.validTo).toISOString() : null,
      usageLimit: f.usageLimit === '' ? null : Number(f.usageLimit),
      perCustomerLimit: f.perCustomerLimit === '' ? null : Number(f.perCustomerLimit),
    };
    if (f.kind === 'happy_hour') body.happyHour = { startHour: Number(f.startHour), endHour: Number(f.endHour), days: f.days };
    if (f.kind === 'bogo') { if (!f.buyItem || !f.getItem) { toast.error('Choose both the item to buy and the free item'); return; } body.bogo = { buyItem: f.buyItem, getItem: f.getItem }; }
    if (f.kind === 'combo') {
      const picks = f.comboItems.filter((c) => c.menuItem);
      if (picks.length < 2) { toast.error('A combo needs at least two items'); return; }
      body.comboItems = picks.map((c) => ({ menuItem: c.menuItem, quantity: Number(c.quantity) || 1 }));
    }
    if (isNew) body.code = f.code.trim().toUpperCase();
    setBusy(true);
    try { if (isNew) await couponsApi.create(body); else await couponsApi.update(coupon._id, body); toast.success(isNew ? 'Coupon created' : 'Coupon updated'); onSaved(); onClose(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };

  // The form state is filled by the effect above; render nothing until it matches this coupon (keeps inputs controlled).
  if (!coupon || f.kind === undefined) return <Dialog open={false} onClose={onClose} />;
  const itemOptions = <>{<option value="">Select item…</option>}{items.map((i) => <option key={i._id} value={i._id}>{i.name}</option>)}</>;
  return (
    <Dialog open wide onClose={onClose} title={isNew ? 'New coupon' : `Edit ${coupon.code}`}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={submit} disabled={isNew && f.code?.trim().length < 3}>Save coupon</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Code" htmlFor="c-code"><Input id="c-code" value={f.code || ''} disabled={!isNew} maxLength={20} onChange={(e) => setF((x) => ({ ...x, code: e.target.value.toUpperCase() }))} placeholder="WELCOME10" /></Field>
        <Field label="Type" htmlFor="c-kind"><Select id="c-kind" value={f.kind || 'percent'} onChange={set('kind')}>{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        <div className="sm:col-span-2"><Field label="Description shown to staff" htmlFor="c-desc"><Input id="c-desc" value={f.description || ''} maxLength={200} onChange={set('description')} /></Field></div>
        {f.kind !== 'bogo' && <Field label={PERCENT_KINDS.includes(f.kind) ? 'Discount (%)' : f.kind === 'combo' ? 'Combo price (₹)' : 'Discount amount (₹)'} htmlFor="c-val"><Input id="c-val" inputMode="decimal" value={f.value ?? ''} onChange={set('value')} /></Field>}
        {PERCENT_KINDS.includes(f.kind) && <Field label="Max discount (₹, optional)" htmlFor="c-max"><Input id="c-max" inputMode="decimal" value={f.maxDiscount || ''} onChange={set('maxDiscount')} /></Field>}
        <Field label="Minimum order (₹)" htmlFor="c-min"><Input id="c-min" inputMode="decimal" value={f.minOrderValue || ''} onChange={set('minOrderValue')} /></Field>
        <Field label="Total uses (blank = unlimited)" htmlFor="c-lim"><Input id="c-lim" inputMode="numeric" value={f.usageLimit} onChange={set('usageLimit')} /></Field>
        <Field label="Uses per customer (needs mobile no.)" htmlFor="c-pc"><Input id="c-pc" inputMode="numeric" value={f.perCustomerLimit} onChange={set('perCustomerLimit')} /></Field>
        <Field label="Valid from" htmlFor="c-from"><Input id="c-from" type="datetime-local" value={f.validFrom || ''} onChange={set('validFrom')} /></Field>
        <Field label="Valid until" htmlFor="c-to"><Input id="c-to" type="datetime-local" value={f.validTo || ''} onChange={set('validTo')} /></Field>
      </div>

      {f.kind === 'happy_hour' && (
        <div className="mt-3 rounded-lg border border-neutral-200 p-3 dark:border-neutral-700">
          <p className="mb-2 text-sm font-medium">Happy hour window (restaurant time zone)</p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="From hour (0-23)" htmlFor="hh-s"><Input id="hh-s" inputMode="numeric" value={f.startHour} onChange={set('startHour')} /></Field>
            <Field label="Until hour (1-24)" htmlFor="hh-e"><Input id="hh-e" inputMode="numeric" value={f.endHour} onChange={set('endHour')} /></Field>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5" role="group" aria-label="Days">
            {DAYS.map((d, i) => <button key={d} type="button" aria-pressed={f.days?.includes(i)} onClick={() => setF((x) => ({ ...x, days: x.days.includes(i) ? x.days.filter((n) => n !== i) : [...x.days, i] }))} className={`rounded-full border px-2.5 py-1 text-xs ${f.days?.includes(i) ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-500/10' : 'border-neutral-300 dark:border-neutral-700'}`}>{d}</button>)}
          </div>
          <p className="mt-1 text-xs text-neutral-500">No day selected means every day.</p>
        </div>
      )}
      {f.kind === 'bogo' && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <Field label="Customer buys" htmlFor="b-buy"><Select id="b-buy" value={f.buyItem} onChange={set('buyItem')}>{itemOptions}</Select></Field>
          <Field label="Gets one free" htmlFor="b-get"><Select id="b-get" value={f.getItem} onChange={set('getItem')}>{itemOptions}</Select></Field>
        </div>
      )}
      {f.kind === 'combo' && (
        <div className="mt-3 space-y-2">
          <p className="text-sm font-medium">Combo items</p>
          {f.comboItems?.map((c, idx) => (
            <div key={idx} className="flex gap-2">
              <Select aria-label={`Combo item ${idx + 1}`} value={c.menuItem} onChange={(e) => setF((x) => ({ ...x, comboItems: x.comboItems.map((y, j) => (j === idx ? { ...y, menuItem: e.target.value } : y)) }))}>{itemOptions}</Select>
              <Input aria-label="Quantity" className="w-20" inputMode="numeric" value={c.quantity} onChange={(e) => setF((x) => ({ ...x, comboItems: x.comboItems.map((y, j) => (j === idx ? { ...y, quantity: e.target.value } : y)) }))} />
            </div>
          ))}
          <Button size="sm" variant="outline" onClick={() => setF((x) => ({ ...x, comboItems: [...x.comboItems, { menuItem: '', quantity: 1 }] }))}><Plus size={14} />Add item</Button>
        </div>
      )}
      <label className="mt-4 flex items-center gap-2 text-sm"><input type="checkbox" className="accent-orange-500" checked={!!f.isActive} onChange={(e) => setF((x) => ({ ...x, isActive: e.target.checked }))} />Active</label>
    </Dialog>
  );
}

export default function Coupons() {
  const { branch } = useBranch();
  const [list, setList] = useState(null);
  const [items, setItems] = useState([]);
  const [error, setError] = useState(null);
  const [editing, setEditing] = useState(null);

  const load = useCallback(async () => {
    try { setList(await couponsApi.list()); setError(null); } catch (e) { setError(errorMessage(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (branch) menuApi.list({ branch: branch._id }).then((r) => setItems(r.data || [])).catch(() => toast.error('Could not load menu items for BOGO/combo offers')); }, [branch]);

  const remove = async (c) => {
    if (!window.confirm(c.usedCount > 0 ? `${c.code} has been used ${c.usedCount} time(s), so it will be deactivated and kept in history. Continue?` : `Delete ${c.code}? This cannot be undone.`)) return;
    try { const r = await couponsApi.remove(c._id); toast.success(r.deleted ? 'Coupon deleted' : 'Coupon deactivated'); load(); } catch (e) { toast.error(errorMessage(e)); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h1 className="text-xl font-bold">Offers & coupons</h1><p className="text-sm text-neutral-500">All rules are checked on the server when a guest applies a code.</p></div>
        <Button onClick={() => setEditing({})}><Plus size={16} />New coupon</Button>
      </div>
      {error && !list && <ErrorState message={error} onRetry={load} />}
      {!list && !error && <div className="grid gap-3 md:grid-cols-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-28" />)}</div>}
      {list?.length === 0 && <EmptyState icon={Tag} title="No coupons yet" description="Create a percentage, flat, happy-hour, BOGO or combo offer for your guests." action={<Button onClick={() => setEditing({})}><Plus size={16} />New coupon</Button>} />}
      <div className="grid gap-3 md:grid-cols-2">
        {list?.map((c) => {
          const expired = c.validTo && new Date(c.validTo) < new Date();
          const exhausted = c.usageLimit && c.usedCount >= c.usageLimit;
          return (
            <Card key={c._id} className="p-4">
              <div className="flex items-start justify-between gap-2">
                <div><p className="font-mono text-base font-bold tracking-wide">{c.code}</p><p className="text-xs text-neutral-500">{KINDS[c.kind]}</p></div>
                <div className="flex gap-1.5">{!c.isActive && <Badge>Inactive</Badge>}{expired && <Badge tone="red">Expired</Badge>}{exhausted && <Badge tone="red">Used up</Badge>}{c.isActive && !expired && !exhausted && <Badge tone="green">Live</Badge>}</div>
              </div>
              <p className="mt-2 text-sm">{describe(c)}</p>
              <p className="mt-1 text-xs text-neutral-500">Used {c.usedCount}{c.usageLimit ? ` / ${c.usageLimit}` : ''} times{c.validTo ? ` · until ${new Date(c.validTo).toLocaleDateString('en-IN')}` : ''}</p>
              <div className="mt-3 flex justify-end gap-2">
                <Button size="sm" variant="outline" onClick={() => setEditing(c)}><Pencil size={14} />Edit</Button>
                <Button size="sm" variant="outline" onClick={() => remove(c)}><Trash2 size={14} />{c.usedCount > 0 ? 'Deactivate' : 'Delete'}</Button>
              </div>
            </Card>
          );
        })}
      </div>
      <CouponDialog coupon={editing} items={items} onClose={() => setEditing(null)} onSaved={load} />
    </div>
  );
}
