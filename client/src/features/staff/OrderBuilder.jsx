import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Gift, Minus, Plus, Search, ShoppingBag, Trash2, Percent, Tag } from 'lucide-react';
import { categoriesApi, customersApi, menuApi, staffOrdersApi } from '@/services/api';
import { errorMessage } from '@/utils/errors';
import { money } from '@/utils/customerFormat';
import { rupeesToPaise } from '@/utils/money';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { cn } from '@/lib/utils';

const newKey = () => `ord-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
const lineKey = (l) => [l.menuItem, l.size || '', [...l.addOns].sort().join(','), l.notes || ''].join('|');

/** Picks size / add-ons / notes for one dish, then hands the chosen line to the cart. */
function OptionsDialog({ item, onClose, onAdd }) {
  const sizes = item?.variants.filter((v) => v.kind === 'size') || [];
  const addons = item?.variants.filter((v) => v.kind === 'addon') || [];
  const [size, setSize] = useState('');
  const [picked, setPicked] = useState([]);
  const [notes, setNotes] = useState('');
  const [qty, setQty] = useState(1);
  useEffect(() => {
    if (!item) return;
    const d = sizes.find((s) => s.isDefault && s.isAvailable) || sizes.find((s) => s.isAvailable);
    setSize(d?._id || ''); setPicked([]); setNotes(''); setQty(1);
  }, [item]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!item) return null;
  const sz = sizes.find((s) => s._id === size);
  const unit = item.basePrice + (sz?.priceDelta || 0) + addons.filter((a) => picked.includes(a._id)).reduce((a, x) => a + x.priceDelta, 0);
  return (
    <Dialog open onClose={onClose} title={item.name}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={() => { onAdd({ item, size: size || undefined, addOns: picked, notes: notes.trim() || undefined, quantity: qty }); onClose(); }}>Add · {money(unit * qty)}</Button></>}>
      <div className="space-y-4">
        {sizes.length > 0 && (
          <fieldset><legend className="mb-1 text-sm font-medium">Size</legend>
            <div className="flex flex-wrap gap-2">
              {sizes.map((s) => (
                <button key={s._id} type="button" disabled={!s.isAvailable} aria-pressed={size === s._id} onClick={() => setSize(s._id)}
                  className={cn('rounded-lg border px-3 py-2 text-sm disabled:opacity-40', size === s._id ? 'border-brand-500 bg-brand-500/10 font-medium text-brand-700 dark:text-brand-400' : 'border-neutral-300 dark:border-neutral-700')}>
                  {s.name}{s.priceDelta ? ` +${money(s.priceDelta)}` : ''}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        {addons.length > 0 && (
          <fieldset><legend className="mb-1 text-sm font-medium">Extras</legend>
            <div className="flex flex-wrap gap-2">
              {addons.map((a) => (
                <button key={a._id} type="button" disabled={!a.isAvailable} aria-pressed={picked.includes(a._id)} onClick={() => setPicked((p) => (p.includes(a._id) ? p.filter((x) => x !== a._id) : [...p, a._id]))}
                  className={cn('rounded-lg border px-3 py-2 text-sm disabled:opacity-40', picked.includes(a._id) ? 'border-brand-500 bg-brand-500/10 font-medium text-brand-700 dark:text-brand-400' : 'border-neutral-300 dark:border-neutral-700')}>
                  {a.name} +{money(a.priceDelta)}
                </button>
              ))}
            </div>
          </fieldset>
        )}
        <Field label="Cooking instructions" htmlFor="opt-notes"><Input id="opt-notes" value={notes} maxLength={200} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. less spicy, no onion" /></Field>
        <div className="flex items-center gap-3"><span className="text-sm font-medium">Quantity</span>
          <Button variant="outline" size="icon" aria-label="Fewer" onClick={() => setQty((q) => Math.max(1, q - 1))}><Minus className="h-4 w-4" /></Button>
          <span className="w-6 text-center font-semibold" aria-live="polite">{qty}</span>
          <Button variant="outline" size="icon" aria-label="More" onClick={() => setQty((q) => Math.min(50, q + 1))}><Plus className="h-4 w-4" /></Button>
        </div>
      </div>
    </Dialog>
  );
}

/**
 * Menu + cart for staff (waiter order entry and the POS). Prices are never calculated here: every change asks the server
 * for an exact quote (GST, coupon, discount) and shows that. `extra` carries the order details owned by the parent
 * (type, table, customer...) and `ready` says whether those are complete enough to place the order.
 */
export default function OrderBuilder({ branchId, extra = {}, ready = true, notReadyHint, placeLabel = 'Place order', onPlaced, details, allowDiscount = false, allowTip = false, allowLoyalty = false, className }) {
  const [menu, setMenu] = useState(null);
  const [cats, setCats] = useState([]);
  const [error, setError] = useState(null);
  const [cat, setCat] = useState('all');
  const [search, setSearch] = useState('');
  const [picking, setPicking] = useState(null);
  const [lines, setLines] = useState([]);
  const [coupon, setCoupon] = useState('');
  const [applied, setApplied] = useState('');
  const [disc, setDisc] = useState({ on: false, type: 'percent', value: '', reason: '' });
  const [tipPct, setTipPct] = useState(0);
  const [note, setNote] = useState('');
  const [quote, setQuote] = useState(null);
  const [quoteErr, setQuoteErr] = useState(null);
  const [busy, setBusy] = useState(false);
  const [member, setMember] = useState(null); // known customer for the typed phone number (points, tier)
  const [redeem, setRedeem] = useState('');
  const key = useRef(newKey());

  const load = useCallback(async () => {
    try {
      const [c, m] = await Promise.all([categoriesApi.list(branchId), menuApi.list({ branch: branchId, available: 'true', limit: 200, all: undefined })]);
      setCats(c.filter((x) => x.isActive !== false)); setMenu(m.data); setError(null);
    } catch (e) { setError(errorMessage(e)); }
  }, [branchId]);
  useEffect(() => { setMenu(null); load(); }, [load]);

  const items = useMemo(() => {
    if (!menu) return [];
    const q = search.trim().toLowerCase();
    const subs = cats.filter((c) => String(c.parent) === cat).map((c) => c._id);
    return menu.filter((i) => i.isActive !== false && (cat === 'all' || i.category === cat || subs.includes(i.category)) && (!q || i.name.toLowerCase().includes(q)));
  }, [menu, cats, cat, search]);

  const add = ({ item, size, addOns, notes, quantity }) => {
    setLines((ls) => {
      const probe = { menuItem: item._id, size, addOns, notes };
      const k = lineKey(probe);
      const at = ls.findIndex((l) => lineKey(l) === k);
      if (at >= 0) return ls.map((l, i) => (i === at ? { ...l, quantity: Math.min(50, l.quantity + quantity) } : l));
      return [...ls, { ...probe, name: item.name, quantity, variants: item.variants }];
    });
  };
  const tapItem = (i) => {
    if (i.variants.some((v) => v.kind === 'size' || v.kind === 'addon')) setPicking(i);
    else add({ item: i, addOns: [], quantity: 1 });
  };
  const setQty = (idx, d) => setLines((ls) => ls.flatMap((l, i) => (i !== idx ? [l] : l.quantity + d <= 0 ? [] : [{ ...l, quantity: Math.min(50, l.quantity + d) }])));

  const cartBody = useMemo(() => ({
    items: lines.map((l) => ({ menuItem: l.menuItem, size: l.size, addOns: l.addOns, quantity: l.quantity, notes: l.notes })),
    ...(applied && { couponCode: applied }),
    ...(allowTip && tipPct > 0 && { tip: { type: 'percent', value: tipPct } }),
    customerPhone: extra.customerPhone || undefined,
    ...(Number(redeem) > 0 && member && { redeemPoints: Number(redeem) }),
  }), [lines, applied, tipPct, allowTip, extra.customerPhone, redeem, member]);

  // Look the customer up as soon as a full phone number is typed
  useEffect(() => {
    const p = (extra.customerPhone || '').replace(/[\s-]/g, '');
    if (!allowLoyalty || p.length < 10) { setMember(null); setRedeem(''); return undefined; }
    let live = true;
    const t = setTimeout(() => customersApi.lookup(extra.customerPhone).then((r) => { if (live) { setMember(r.found ? { ...r.member, rules: r.rules } : null); if (!r.found) setRedeem(''); } }).catch(() => live && setMember(null)), 300);
    return () => { live = false; clearTimeout(t); };
  }, [allowLoyalty, extra.customerPhone]);
  const discountBody = useMemo(() => {
    if (!disc.on) return undefined;
    const v = disc.type === 'percent' ? parseFloat(disc.value) : rupeesToPaise(disc.value);
    return Number.isFinite(v) && v > 0 ? { type: disc.type, value: v, reason: disc.reason.trim() } : undefined;
  }, [disc]);

  // Ask the server for the exact totals whenever the cart changes.
  useEffect(() => {
    if (!lines.length) { setQuote(null); setQuoteErr(null); return undefined; }
    let live = true;
    const t = setTimeout(async () => {
      try { const q = await staffOrdersApi.quote({ branch: branchId, ...cartBody, discount: discountBody }); if (live) { setQuote(q); setQuoteErr(q.couponError || null); } } catch (e) { if (live) { setQuote(null); setQuoteErr(errorMessage(e)); } }
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [branchId, cartBody, discountBody, lines.length]);

  const reset = () => { setLines([]); setCoupon(''); setApplied(''); setDisc({ on: false, type: 'percent', value: '', reason: '' }); setTipPct(0); setNote(''); setQuote(null); setRedeem(''); key.current = newKey(); };

  const place = async () => {
    setBusy(true);
    try {
      const order = await staffOrdersApi.place({ branch: branchId, ...extra, ...cartBody, discount: discountBody, specialInstructions: note.trim() || undefined }, key.current);
      toast.success(`Order #${order.orderNo} sent to the kitchen`);
      const done = onPlaced?.(order);
      if (done !== false) reset();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const discountMissingReason = disc.on && discountBody && !discountBody.reason;
  const count = lines.reduce((a, l) => a + l.quantity, 0);

  if (error) return <ErrorState message={error} onRetry={load} />;
  return (
    <div className={cn('grid gap-4 lg:grid-cols-[1fr_360px]', className)}>
      <div className="min-w-0 space-y-3">
        <div className="relative"><Search className="pointer-events-none absolute left-3 top-3 h-4 w-4 text-neutral-400" aria-hidden />
          <Input aria-label="Search the menu" className="pl-9" placeholder="Search dishes…" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <div className="flex gap-2 overflow-x-auto pb-1" role="tablist" aria-label="Categories">
          {[{ _id: 'all', name: 'All' }, ...cats.filter((c) => !c.parent)].map((c) => (
            <button key={c._id} role="tab" aria-selected={cat === c._id} onClick={() => setCat(c._id)}
              className={cn('whitespace-nowrap rounded-full border px-3 py-1.5 text-sm', cat === c._id ? 'border-brand-500 bg-brand-500 text-white' : 'border-neutral-300 dark:border-neutral-700')}>{c.name}</button>
          ))}
        </div>
        {!menu ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{[...Array(6)].map((_, i) => <Skeleton key={i} className="h-24" />)}</div>
          : !items.length ? <Card><EmptyState title="No dishes found" description="Try another category or search." /></Card>
            : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4">
                {items.map((i) => (
                  <button key={i._id} onClick={() => tapItem(i)} disabled={!i.isAvailable}
                    className="flex min-h-[92px] flex-col justify-between rounded-xl border border-neutral-200 bg-white p-3 text-left transition hover:border-brand-500 disabled:opacity-40 dark:border-neutral-800 dark:bg-charcoal-900">
                    <span className="flex items-start gap-1.5 text-sm font-medium leading-snug">
                      <span className={cn('mt-1 h-2.5 w-2.5 shrink-0 rounded-sm border', i.isVeg ? 'border-green-600 bg-green-500' : 'border-red-600 bg-red-500')} aria-label={i.isVeg ? 'Vegetarian' : 'Non-vegetarian'} />{i.name}
                    </span>
                    <span className="mt-2 flex items-center justify-between text-xs text-neutral-500"><span>{money(i.basePrice)}{i.variants.some((v) => v.kind === 'size') ? '+' : ''}</span>{!i.isAvailable && <Badge tone="red">Out of stock</Badge>}</span>
                  </button>
                ))}
              </div>
            )}
      </div>

      <Card className="h-fit space-y-3 p-4 lg:sticky lg:top-20">
        <div className="flex items-center justify-between"><h2 className="flex items-center gap-2 font-semibold"><ShoppingBag className="h-4 w-4" aria-hidden /> Current order</h2>{count > 0 && <Badge tone="brand">{count} item{count > 1 ? 's' : ''}</Badge>}</div>
        {details}
        {!lines.length ? <p className="py-6 text-center text-sm text-neutral-500">Tap a dish to add it.</p> : (
          <ul className="max-h-[34vh] divide-y overflow-auto dark:divide-neutral-800">
            {lines.map((l, idx) => {
              const q = quote?.lines?.[idx];
              const sizeName = l.variants.find((v) => v._id === l.size)?.name;
              const extras = l.variants.filter((v) => l.addOns.includes(v._id)).map((v) => v.name);
              return (
                <li key={lineKey(l)} className="flex items-start gap-2 py-2">
                  <div className="min-w-0 flex-1"><p className="text-sm font-medium">{l.name}{sizeName ? ` · ${sizeName}` : ''}</p>
                    {(extras.length > 0 || l.notes) && <p className="truncate text-xs text-neutral-500">{[...extras, l.notes].filter(Boolean).join(' · ')}</p>}
                    <p className="text-xs text-neutral-500">{q ? money(q.lineTotal) : '…'}</p></div>
                  <div className="flex items-center gap-1">
                    <Button variant="outline" size="icon" className="h-7 w-7" aria-label={`Remove one ${l.name}`} onClick={() => setQty(idx, -1)}>{l.quantity === 1 ? <Trash2 className="h-3.5 w-3.5 text-red-500" /> : <Minus className="h-3.5 w-3.5" />}</Button>
                    <span className="w-5 text-center text-sm font-semibold">{l.quantity}</span>
                    <Button variant="outline" size="icon" className="h-7 w-7" aria-label={`Add one ${l.name}`} onClick={() => setQty(idx, 1)}><Plus className="h-3.5 w-3.5" /></Button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
        {lines.length > 0 && (
          <>
            <Field label="Note for the kitchen" htmlFor="ob-note"><Input id="ob-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} placeholder="Optional" /></Field>
            <div className="flex gap-2">
              <Input aria-label="Coupon code" className="uppercase" placeholder="Coupon" value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} disabled={disc.on} />
              {applied ? <Button variant="outline" onClick={() => { setApplied(''); setCoupon(''); }}>Remove</Button> : <Button variant="outline" disabled={coupon.trim().length < 2 || disc.on} onClick={() => setApplied(coupon.trim())}><Tag className="h-4 w-4" /> Apply</Button>}
            </div>
            {allowDiscount && (
              <div className="space-y-2 rounded-lg border border-dashed p-2 dark:border-neutral-700">
                <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={disc.on} disabled={!!applied} onChange={(e) => setDisc({ ...disc, on: e.target.checked })} /> <Percent className="h-3.5 w-3.5" aria-hidden /> Give a discount</label>
                {disc.on && (
                  <div className="grid grid-cols-[110px_1fr] gap-2">
                    <Select aria-label="Discount type" value={disc.type} onChange={(e) => setDisc({ ...disc, type: e.target.value, value: '' })}><option value="percent">Percent %</option><option value="amount">Amount ₹</option></Select>
                    <Input aria-label="Discount value" inputMode="decimal" placeholder={disc.type === 'percent' ? 'e.g. 10' : 'e.g. 50'} value={disc.value} onChange={(e) => setDisc({ ...disc, value: e.target.value })} />
                    <Input aria-label="Discount reason" className="col-span-2" placeholder="Reason (required)" maxLength={120} value={disc.reason} onChange={(e) => setDisc({ ...disc, reason: e.target.value })} />
                  </div>
                )}
              </div>
            )}
            {allowLoyalty && member && (
              <div className="space-y-2 rounded-lg border border-brand-500/40 bg-brand-500/5 p-2 text-sm">
                <div className="flex items-center justify-between gap-2"><span className="flex items-center gap-1.5 font-medium"><Gift className="h-3.5 w-3.5 text-brand-600" aria-hidden /> {member.name || 'Member'}{member.tier !== 'none' && <Badge tone="brand" className="capitalize">{member.tier}</Badge>}</span><span className="text-xs text-neutral-500">{member.points} pts · worth {money(member.pointsValue)}</span></div>
                {member.discountPercent > 0 && !redeem && !applied && !disc.on && <p className="text-xs text-green-700 dark:text-green-400">{member.discountPercent}% member discount is applied automatically.</p>}
                {member.rules?.enabled && member.points >= member.rules.minRedeem && (
                  <div className="flex items-center gap-2">
                    <Input aria-label="Points to redeem" inputMode="numeric" placeholder={`Redeem points (min ${member.rules.minRedeem})`} value={redeem} disabled={!!applied || disc.on} onChange={(e) => setRedeem(e.target.value.replace(/\D/g, '').slice(0, 7))} />
                    <Button type="button" variant="outline" size="sm" disabled={!!applied || disc.on} onClick={() => setRedeem(String(member.points))}>All</Button>
                  </div>
                )}
                {Number(redeem) > 0 && Number(redeem) < (member.rules?.minRedeem || 1) && <p className="text-xs text-amber-600">At least {member.rules.minRedeem} points are needed.</p>}
              </div>
            )}
            {allowTip && (
              <div className="flex items-center gap-2 text-sm"><span>Tip</span>{[0, 5, 10].map((p) => <button key={p} type="button" aria-pressed={tipPct === p} onClick={() => setTipPct(p)} className={cn('rounded-full border px-3 py-1 text-xs', tipPct === p ? 'border-brand-500 bg-brand-500/10 text-brand-700' : 'border-neutral-300 dark:border-neutral-700')}>{p ? `${p}%` : 'None'}</button>)}</div>
            )}
            <dl className="space-y-1 border-t pt-3 text-sm dark:border-neutral-800" aria-live="polite">
              {quote ? (
                <>
                  <div className="flex justify-between"><dt className="text-neutral-500">Subtotal</dt><dd>{money(quote.totals.subtotal)}</dd></div>
                  {quote.totals.discount > 0 && <div className="flex justify-between text-green-700 dark:text-green-400"><dt>{quote.manualDiscount?.reason ? quote.manualDiscount.reason : `Discount${quote.coupon ? ` (${quote.coupon.code})` : ''}`}</dt><dd>−{money(quote.totals.discount)}</dd></div>}
                  {quote.totals.taxes.map((t) => <div key={`${t.name}${t.rateBp}`} className="flex justify-between"><dt className="text-neutral-500">{t.name} ({t.rateBp / 100}%)</dt><dd>{money(t.amount)}</dd></div>)}
                  {quote.totals.tip > 0 && <div className="flex justify-between"><dt className="text-neutral-500">Tip</dt><dd>{money(quote.totals.tip)}</dd></div>}
                  <div className="flex justify-between border-t pt-2 text-base font-bold dark:border-neutral-800"><dt>Total</dt><dd>{money(quote.totals.grandTotal)}</dd></div>
                </>
              ) : <p className="text-neutral-500">{quoteErr || 'Calculating…'}</p>}
              {quote && quoteErr && <p className="text-xs text-red-600">{quoteErr}</p>}
            </dl>
            <Button className="w-full" size="lg" loading={busy} disabled={!quote || !ready || discountMissingReason || (disc.on && !discountBody)} onClick={place}>{placeLabel}{quote ? ` · ${money(quote.totals.grandTotal)}` : ''}</Button>
            {!ready && notReadyHint && <p className="text-center text-xs text-amber-600">{notReadyHint}</p>}
            {discountMissingReason && <p className="text-center text-xs text-amber-600">Give a reason for the discount.</p>}
          </>
        )}
      </Card>
      <OptionsDialog item={picking} onClose={() => setPicking(null)} onAdd={add} />
    </div>
  );
}

