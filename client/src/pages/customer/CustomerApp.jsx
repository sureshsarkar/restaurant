import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useDispatch, useSelector } from 'react-redux';
import { toast } from 'sonner';
import { AnimatePresence, motion } from 'framer-motion';
import { BellRing, Check, ChevronLeft, CreditCard, Droplets, FileText, HandHelping, Languages, Leaf, Minus, Plus, Receipt, Search, ShoppingBag, Star, Tag, Timer, UtensilsCrossed, WifiOff, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge, Skeleton } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import { errorMessage } from '@/utils/errors';
import { defaultSize, dispName, estimateUnit, money, STEPS } from '@/utils/customerFormat';
import { guestApi, join, payApi } from '@/services/customerApi';
import PaymentSheet from '@/features/customer/PaymentSheet';
import { addLine, clearAfterOrder, dropMissing, hydrate, removeLine, setField, setQuantity } from '@/features/customer/cartSlice';
import { useLiveOrders } from '@/features/customer/useLiveOrders';

const VegDot = ({ veg }) => (
  <span className={cn('inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border-2', veg ? 'border-green-600' : 'border-red-600')} title={veg ? 'Vegetarian' : 'Non-vegetarian'}>
    <span className={cn('h-2 w-2 rounded-full', veg ? 'bg-green-600' : 'bg-red-600')} />
  </span>
);

function Sheet({ open, onClose, title, children, footer }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = ''; };
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-50 flex items-end justify-center bg-black/50" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.div role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}
            className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-t-2xl bg-white shadow-xl dark:bg-neutral-900"
            initial={{ y: '100%' }} animate={{ y: 0 }} exit={{ y: '100%' }} transition={{ type: 'spring', damping: 30, stiffness: 320 }}>
            <div className="flex items-center justify-between border-b border-neutral-200 px-4 py-3 dark:border-neutral-800">
              <h2 className="text-base font-semibold">{title}</h2>
              <button onClick={onClose} aria-label="Close" className="rounded-full p-1.5 hover:bg-neutral-100 dark:hover:bg-neutral-800"><X size={18} /></button>
            </div>
            <div className="flex-1 overflow-y-auto px-4 py-3">{children}</div>
            {footer && <div className="border-t border-neutral-200 p-3 dark:border-neutral-800">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function Stepper({ value, onChange, min = 1 }) {
  return (
    <div className="inline-flex items-center rounded-lg border border-neutral-300 dark:border-neutral-700">
      <button aria-label="Decrease" className="grid h-9 w-9 place-items-center disabled:opacity-40" disabled={value <= min && min > 0} onClick={() => onChange(value - 1)}><Minus size={16} /></button>
      <span className="w-8 text-center text-sm font-semibold tabular-nums" aria-live="polite">{value}</span>
      <button aria-label="Increase" className="grid h-9 w-9 place-items-center disabled:opacity-40" disabled={value >= 20} onClick={() => onChange(value + 1)}><Plus size={16} /></button>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
// Item customisation sheet
// ---------------------------------------------------------------------------------------------
function ItemSheet({ item, lang, onClose, onAdd }) {
  const [size, setSize] = useState();
  const [addOns, setAddOns] = useState([]);
  const [qty, setQty] = useState(1);
  const [notes, setNotes] = useState('');
  useEffect(() => { if (item) { setSize(defaultSize(item)); setAddOns([]); setQty(1); setNotes(''); } }, [item]);
  if (!item) return <Sheet open={false} onClose={onClose} />;
  const { unit, before } = estimateUnit(item, size, addOns);
  const toggle = (id) => setAddOns((a) => (a.includes(id) ? a.filter((x) => x !== id) : [...a, id]));
  return (
    <Sheet open onClose={onClose} title={dispName(item, lang)}
      footer={<Button size="lg" className="w-full" disabled={!item.isAvailable || (item.sizes.length > 0 && !size)} onClick={() => { onAdd({ menuItem: item._id, size, addOns, quantity: qty, notes: notes.trim() || undefined }); onClose(); }}>
        Add {qty} to cart · {money(unit * qty)}
      </Button>}>
      {item.images?.[0]?.url && <img src={item.images[0].url} alt={item.name} className="mb-3 h-44 w-full rounded-xl object-cover" />}
      <div className="flex items-center gap-2"><VegDot veg={item.isVeg} />{item.isBestseller && <Badge tone="brand">Bestseller</Badge>}</div>
      {item.description && <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">{item.description}</p>}
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-neutral-500">
        {item.prepTimeMin && <span className="inline-flex items-center gap-1"><Timer size={13} />{item.prepTimeMin} min</span>}
        {item.rating?.count > 0 && <span className="inline-flex items-center gap-1"><Star size={13} className="fill-amber-400 text-amber-400" />{item.rating.average?.toFixed?.(1)} ({item.rating.count})</span>}
      </div>
      {(item.ingredients?.length > 0 || item.allergens?.length > 0) && (
        <div className="mt-2 space-y-1 text-xs text-neutral-500">
          {item.ingredients?.length > 0 && <p><b>Ingredients:</b> {item.ingredients.join(', ')}</p>}
          {item.allergens?.length > 0 && <p className="text-amber-700 dark:text-amber-400"><b>Allergens:</b> {item.allergens.join(', ')}</p>}
        </div>
      )}

      {item.sizes.length > 0 && (
        <fieldset className="mt-4">
          <legend className="mb-2 text-sm font-semibold">Choose size</legend>
          <div className="space-y-2">
            {item.sizes.map((s) => (
              <label key={s._id} className={cn('flex cursor-pointer items-center justify-between rounded-lg border px-3 py-2.5 text-sm', size === s._id ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10' : 'border-neutral-200 dark:border-neutral-700', !s.isAvailable && 'cursor-not-allowed opacity-50')}>
                <span className="flex items-center gap-2"><input type="radio" name="size" className="accent-orange-500" checked={size === s._id} disabled={!s.isAvailable} onChange={() => setSize(s._id)} />{dispName(s, lang)}{!s.isAvailable && <span className="text-xs text-red-600">Unavailable</span>}</span>
                <span className="text-neutral-500">{s.priceDelta ? `${s.priceDelta > 0 ? '+' : ''}${money(s.priceDelta)}` : 'Included'}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      {item.addOns.length > 0 && (
        <fieldset className="mt-4">
          <legend className="mb-2 text-sm font-semibold">Extras</legend>
          <div className="space-y-2">
            {item.addOns.map((a) => (
              <label key={a._id} className={cn('flex cursor-pointer items-center justify-between rounded-lg border px-3 py-2.5 text-sm', addOns.includes(a._id) ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10' : 'border-neutral-200 dark:border-neutral-700', !a.isAvailable && 'cursor-not-allowed opacity-50')}>
                <span className="flex items-center gap-2"><input type="checkbox" className="accent-orange-500" checked={addOns.includes(a._id)} disabled={!a.isAvailable} onChange={() => toggle(a._id)} />{dispName(a, lang)}{!a.isAvailable && <span className="text-xs text-red-600">Unavailable</span>}</span>
                <span className="text-neutral-500">+{money(a.priceDelta)}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <label className="mt-4 block text-sm font-semibold" htmlFor="notes">Cooking instructions</label>
      <Input id="notes" className="mt-1" placeholder="e.g. less spicy, no onion" maxLength={200} value={notes} onChange={(e) => setNotes(e.target.value)} />
      <div className="mt-4 flex items-center justify-between">
        <span className="text-sm font-semibold">Quantity</span>
        <div className="flex items-center gap-3">
          {before !== unit && <span className="text-xs text-neutral-400 line-through">{money(before)}</span>}
          <Stepper value={qty} onChange={setQty} />
        </div>
      </div>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------------------------
// Cart + checkout
// ---------------------------------------------------------------------------------------------
function CartSheet({ open, onClose, menu, lang, onPlaced }) {
  const dispatch = useDispatch();
  const cart = useSelector((s) => s.cart);
  const [quote, setQuote] = useState(null);
  const [quoting, setQuoting] = useState(false);
  const [quoteErr, setQuoteErr] = useState(null);
  const [couponInput, setCouponInput] = useState(cart.couponCode || '');
  const [placing, setPlacing] = useState(false);
  const keyRef = useRef(null); // one idempotency key per attempt, reused on retry so a double tap / flaky network never duplicates an order

  const itemsById = useMemo(() => Object.fromEntries(menu.items.map((i) => [i._id, i])), [menu]);
  const payload = useMemo(() => ({
    items: cart.lines.map((l) => ({ menuItem: l.menuItem, size: l.size, addOns: l.addOns, quantity: l.quantity, notes: l.notes })),
    couponCode: cart.couponCode || undefined,
    tip: cart.tip.value > 0 ? cart.tip : undefined,
    customerPhone: /^[6-9]\d{9}$/.test(cart.customerPhone) ? cart.customerPhone : undefined,
  }), [cart.lines, cart.couponCode, cart.tip, cart.customerPhone]);
  const payloadKey = JSON.stringify(payload);

  useEffect(() => {
    if (!open || cart.lines.length === 0) { setQuote(null); return undefined; }
    let cancelled = false;
    setQuoting(true);
    const t = setTimeout(async () => {
      try {
        const q = await guestApi.quote(payload);
        if (cancelled) return;
        setQuote(q); setQuoteErr(null);
        if (q.couponError) toast.error(q.couponError);
      } catch (e) {
        if (!cancelled) setQuoteErr(errorMessage(e));
      } finally { if (!cancelled) setQuoting(false); }
    }, 250);
    return () => { cancelled = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, payloadKey]);

  const applyCoupon = () => dispatch(setField(['couponCode', couponInput.trim().toUpperCase()]));
  const clearCoupon = () => { setCouponInput(''); dispatch(setField(['couponCode', ''])); };
  const tipOptions = menu.tipOptionsPercent;
  const options = menu.paymentOptions.filter((o) => o.enabled);
  const choice = options.some((o) => o.key === cart.paymentChoice) ? cart.paymentChoice : options[0]?.key;

  const place = async () => {
    if (cart.customerPhone && !/^[6-9]\d{9}$/.test(cart.customerPhone)) { toast.error('Enter a valid 10-digit mobile number or leave it empty'); return; }
    setPlacing(true);
    keyRef.current ??= crypto.randomUUID();
    try {
      const order = await guestApi.placeOrder({
        ...payload, paymentChoice: choice,
        customerName: cart.customerName.trim() || undefined,
        specialInstructions: cart.specialInstructions.trim() || undefined,
      }, keyRef.current);
      keyRef.current = null;
      dispatch(clearAfterOrder());
      onPlaced(order);
    } catch (e) {
      const code = e?.response?.data?.error?.code;
      if (code === 'OUT_OF_STOCK' || e?.response?.status === 400) keyRef.current = null; // the cart changed, so it is a new attempt
      toast.error(errorMessage(e, 'Could not place the order. Please try again.'));
    } finally { setPlacing(false); }
  };

  const t = quote?.totals;
  return (
    <Sheet open={open} onClose={onClose} title="Your order"
      footer={cart.lines.length > 0 && (
        <Button size="lg" className="w-full" loading={placing} disabled={!t || quoting || !!quoteErr || !choice} onClick={place}>
          {t ? `Place order · ${money(t.grandTotal)}` : 'Calculating…'}
        </Button>
      )}>
      {cart.lines.length === 0 ? (
        <div className="py-12 text-center text-sm text-neutral-500"><ShoppingBag className="mx-auto mb-2" />Your cart is empty.</div>
      ) : (
        <div className="space-y-4">
          <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
            {cart.lines.map((l) => {
              const item = itemsById[l.menuItem];
              if (!item) return null;
              const size = item.sizes.find((s) => s._id === l.size);
              const extras = l.addOns.map((id) => item.addOns.find((a) => a._id === id)?.name).filter(Boolean);
              const priced = quote?.lines?.[cart.lines.indexOf(l)];
              return (
                <li key={l.key} className="flex items-start gap-3 py-3">
                  <VegDot veg={item.isVeg} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{dispName(item, lang)}{size && <span className="text-neutral-500"> · {size.name}</span>}</p>
                    {extras.length > 0 && <p className="text-xs text-neutral-500">+ {extras.join(', ')}</p>}
                    {l.notes && <p className="text-xs italic text-neutral-500">“{l.notes}”</p>}
                    <button className="mt-1 text-xs text-red-600" onClick={() => dispatch(removeLine(l.key))}>Remove</button>
                  </div>
                  <div className="text-right">
                    <Stepper value={l.quantity} min={0} onChange={(q) => dispatch(setQuantity({ key: l.key, quantity: q }))} />
                    <p className="mt-1 text-sm font-semibold tabular-nums">{priced ? money(priced.lineTotal) : '…'}</p>
                  </div>
                </li>
              );
            })}
          </ul>

          <div>
            <label htmlFor="coupon" className="mb-1 flex items-center gap-1.5 text-sm font-semibold"><Tag size={15} />Coupon</label>
            <div className="flex gap-2">
              <Input id="coupon" placeholder="Enter code" value={couponInput} onChange={(e) => setCouponInput(e.target.value.toUpperCase())} onKeyDown={(e) => e.key === 'Enter' && applyCoupon()} maxLength={30} />
              {cart.couponCode ? <Button variant="outline" onClick={clearCoupon}>Remove</Button> : <Button variant="outline" onClick={applyCoupon} disabled={!couponInput.trim()}>Apply</Button>}
            </div>
            {quote?.coupon && <p className="mt-1 text-xs text-green-700 dark:text-green-400">{quote.coupon.code} applied — you save {money(quote.coupon.discount)}</p>}
            <p className="mt-1 text-xs text-neutral-500">Some offers need your mobile number (below).</p>
          </div>

          <div>
            <p className="mb-1 text-sm font-semibold">Tip (optional)</p>
            <div className="flex flex-wrap gap-2">
              {tipOptions.map((p) => (
                <button key={p} onClick={() => dispatch(setField(['tip', { type: 'percent', value: p }]))}
                  className={cn('rounded-full border px-3 py-1.5 text-sm', cart.tip.value === p && cart.tip.type === 'percent' ? 'border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-500/10' : 'border-neutral-300 dark:border-neutral-700')}>
                  {p === 0 ? 'No tip' : `${p}%`}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div><label htmlFor="cname" className="text-xs font-medium text-neutral-500">Name (optional)</label><Input id="cname" value={cart.customerName} maxLength={60} onChange={(e) => dispatch(setField(['customerName', e.target.value]))} /></div>
            <div><label htmlFor="cphone" className="text-xs font-medium text-neutral-500">Mobile (optional)</label><Input id="cphone" inputMode="numeric" maxLength={10} value={cart.customerPhone} onChange={(e) => dispatch(setField(['customerPhone', e.target.value.replace(/\D/g, '')]))} /></div>
          </div>
          <div>
            <label htmlFor="sinst" className="text-xs font-medium text-neutral-500">Note for the kitchen (optional)</label>
            <Input id="sinst" maxLength={300} value={cart.specialInstructions} onChange={(e) => dispatch(setField(['specialInstructions', e.target.value]))} />
          </div>

          <fieldset>
            <legend className="mb-1 text-sm font-semibold">Payment</legend>
            <div className="space-y-2">
              {menu.paymentOptions.map((o) => (
                <label key={o.key} className={cn('flex items-center gap-2 rounded-lg border px-3 py-2.5 text-sm', choice === o.key ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10' : 'border-neutral-200 dark:border-neutral-700', !o.enabled && 'opacity-50')}>
                  <input type="radio" name="pay" className="accent-orange-500" disabled={!o.enabled} checked={choice === o.key} onChange={() => dispatch(setField(['paymentChoice', o.key]))} />
                  <span className="flex-1">{o.label}</span>
                  {o.enabled && o.testMode && <span className="rounded bg-amber-100 px-1.5 text-[10px] font-semibold text-amber-800">TEST</span>}
                  {!o.enabled && o.reason && <span className="text-xs text-neutral-500">{o.reason}</span>}
                </label>
              ))}
            </div>
          </fieldset>

          {quoteErr && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">{quoteErr}</p>}
          {t && (
            <dl className={cn('space-y-1 rounded-xl bg-neutral-50 p-3 text-sm dark:bg-neutral-800/50', quoting && 'opacity-60')}>
              <Row k="Subtotal" v={money(t.subtotal)} />
              {t.offerSavings > 0 && <Row k="Item offers (already applied)" v={`−${money(t.offerSavings)}`} muted />}
              {t.discount > 0 && <Row k="Discount" v={`−${money(t.discount)}`} green />}
              {t.taxes.map((x) => <Row key={x.name + x.rateBp} k={`${x.name} (${x.rateBp / 100}%)`} v={money(x.amount)} muted />)}
              {t.taxIncluded > 0 && <Row k="Tax included in prices" v={money(t.taxIncluded)} muted />}
              {t.tip > 0 && <Row k="Tip" v={money(t.tip)} />}
              <div className="flex justify-between border-t border-neutral-200 pt-2 text-base font-bold dark:border-neutral-700"><dt>Total</dt><dd className="tabular-nums">{money(t.grandTotal)}</dd></div>
            </dl>
          )}
        </div>
      )}
    </Sheet>
  );
}
const Row = ({ k, v, muted, green }) => (
  <div className={cn('flex justify-between', muted && 'text-neutral-500', green && 'text-green-700 dark:text-green-400')}><dt>{k}</dt><dd className="tabular-nums">{v}</dd></div>
);

// ---------------------------------------------------------------------------------------------
// Orders / tracking
// ---------------------------------------------------------------------------------------------
const PAY_LABEL = { paid: 'Paid', partial: 'Part paid', pending: 'Payment pending', failed: 'Payment failed', refunded: 'Refunded', partially_refunded: 'Part refunded' };
const StarInput = ({ value, onChange, size = 22, label }) => (
  <div role="radiogroup" aria-label={label} className="flex gap-0.5">
    {[1, 2, 3, 4, 5].map((n) => <button key={n} type="button" role="radio" aria-checked={value === n} aria-label={`${n} star${n > 1 ? 's' : ''}`} onClick={() => onChange(n)} className={cn('leading-none', n <= value ? 'text-amber-400' : 'text-neutral-300 dark:text-neutral-600')} style={{ fontSize: size }}>★</button>)}
  </div>
);

/** After the food is served the guest can rate the visit and, if they like, each dish. Asked once per order. */
function RateOrder({ o, onDone }) {
  const [rating, setRating] = useState(0);
  const [dishes, setDishes] = useState({});
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const send = async () => {
    setBusy(true);
    try {
      const items = o.items.filter((i) => dishes[i.menuItem]).map((i) => ({ menuItem: i.menuItem, rating: dishes[i.menuItem] }));
      await guestApi.review({ orderId: o._id, rating, comment: comment.trim() || undefined, items: items.length ? items : undefined });
      toast.success('Thank you for your feedback!'); onDone?.();
    } catch (e) { toast.error(e.response?.data?.error?.message || 'Could not send your rating. Please try again.'); } finally { setBusy(false); }
  };
  const unique = [...new Map(o.items.map((i) => [i.menuItem, i])).values()];
  return (
    <div className="mt-3 space-y-2 rounded-lg border border-dashed border-neutral-300 p-3 dark:border-neutral-700">
      <p className="text-sm font-medium">How was it?</p>
      <StarInput value={rating} onChange={setRating} size={28} label="Overall rating" />
      {rating > 0 && (
        <>
          {unique.length > 0 && <div className="space-y-1"><p className="text-xs text-neutral-500">Rate the dishes (optional)</p>{unique.map((i) => <div key={i.menuItem} className="flex items-center justify-between gap-2 text-sm"><span className="truncate">{i.name}</span><StarInput value={dishes[i.menuItem] || 0} onChange={(n) => setDishes({ ...dishes, [i.menuItem]: n })} size={18} label={`Rate ${i.name}`} /></div>)}</div>}
          <textarea aria-label="Comment" rows={2} maxLength={500} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Anything we should know? (optional)" className="w-full rounded-lg border border-neutral-300 bg-transparent p-2 text-sm dark:border-neutral-700" />
          <Button size="sm" className="w-full" loading={busy} onClick={send}>Send rating</Button>
        </>
      )}
    </div>
  );
}

function OrderCard({ o, onCancel, onPay, canPayOnline, onRated }) {
  const cancelled = o.status === 'cancelled';
  const idx = STEPS.findIndex(([k]) => k === (o.status === 'completed' ? 'served' : o.status));
  return (
    <div className="rounded-xl border border-neutral-200 p-3 dark:border-neutral-800">
      <div className="flex items-center justify-between">
        <p className="text-sm font-semibold">Order #{o.orderNo}</p>
        <Badge tone={cancelled ? 'red' : o.status === 'served' || o.status === 'completed' ? 'green' : 'brand'}>{o.status.replace('_', ' ')}</Badge>
      </div>
      {cancelled ? (
        <p className="mt-2 text-sm text-red-600">Cancelled{o.cancelReason ? ` — ${o.cancelReason}` : ''}</p>
      ) : (
        <ol className="mt-3 flex items-center" aria-label="Order progress">
          {STEPS.map(([k, label], i) => (
            <li key={k} className="flex flex-1 flex-col items-center text-center">
              <div className="flex w-full items-center">
                <span className={cn('h-0.5 flex-1', i === 0 ? 'opacity-0' : i <= idx ? 'bg-brand-500' : 'bg-neutral-200 dark:bg-neutral-700')} />
                <span className={cn('grid h-6 w-6 place-items-center rounded-full text-white', i <= idx ? 'bg-brand-500' : 'bg-neutral-300 dark:bg-neutral-700', i === idx && 'ring-4 ring-brand-500/25')}>{i < idx || o.status === 'served' ? <Check size={14} /> : <span className="text-[10px]">{i + 1}</span>}</span>
                <span className={cn('h-0.5 flex-1', i === STEPS.length - 1 ? 'opacity-0' : i < idx ? 'bg-brand-500' : 'bg-neutral-200 dark:bg-neutral-700')} />
              </div>
              <span className={cn('mt-1 text-[11px]', i <= idx ? 'font-semibold' : 'text-neutral-500')}>{label}</span>
            </li>
          ))}
        </ol>
      )}
      {o.status === 'placed' && <p className="mt-2 text-xs text-neutral-500">Waiting for the restaurant to confirm your order.</p>}
      {o.estimatedReadyAt && ['confirmed', 'preparing'].includes(o.status) && <p className="mt-2 text-xs text-neutral-500">Estimated ready around {new Date(o.estimatedReadyAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</p>}
      <ul className="mt-3 space-y-1 text-sm">
        {o.items.map((it) => (
          <li key={it._id} className="flex justify-between gap-2"><span>{it.quantity} × {it.name}{it.size ? ` (${it.size})` : ''}{it.addOns.length ? ` + ${it.addOns.join(', ')}` : ''}</span><span className="tabular-nums text-neutral-500">{money(it.lineTotal)}</span></li>
        ))}
      </ul>
      <div className="mt-2 flex items-center justify-between border-t border-neutral-100 pt-2 text-sm font-semibold dark:border-neutral-800">
        <span>Total · {PAY_LABEL[o.paymentStatus] || (o.paymentChoice === 'pay_after_dining' ? 'Pay after dining' : 'Pay at counter')}</span><span className="tabular-nums">{money(o.totals.grandTotal)}</span>
      </div>
      {o.totals.paid > 0 && o.totals.paid < o.totals.grandTotal && <p className="mt-1 text-xs text-neutral-500">{money(o.totals.paid)} paid · {money(o.totals.grandTotal - o.totals.paid)} due</p>}
      {o.paymentStatus === 'failed' && o.status === 'placed' && <p className="mt-1 text-xs text-red-600">Your payment did not go through. Pay again to send the order to the kitchen.</p>}
      {o.paymentStatus === 'pending' && o.status === 'placed' && o.paymentChoice === 'pay_now' && <p className="mt-1 text-xs text-neutral-500">The kitchen starts as soon as your payment is confirmed.</p>}
      <div className="mt-2 flex flex-wrap items-center gap-3">
        {canPayOnline && o.status !== 'cancelled' && o.totals.grandTotal - (o.totals.paid || 0) > 0 && <Button size="sm" onClick={() => onPay(o)}><CreditCard size={14} />Pay online</Button>}
        {o.canCancel && <button className="text-xs font-medium text-red-600" onClick={() => onCancel(o)}>Cancel this order</button>}
      </div>
      {['served', 'completed'].includes(o.status) && !o.reviewed && <RateOrder o={o} onDone={onRated} />}
    </div>
  );
}

function OrdersSheet({ open, onClose, orders, error, onCancel, bill, onPay, onOpenInvoice, onRated }) {
  const canPayOnline = !!bill?.gateway?.enabled;
  return (
    <Sheet open={open} onClose={onClose} title="Your orders">
      {bill && bill.grandTotal > 0 && (
        <div className="mb-3 rounded-xl bg-neutral-50 p-3 text-sm dark:bg-neutral-800/50">
          <div className="flex justify-between"><span>Table bill</span><span className="tabular-nums">{money(bill.grandTotal)}</span></div>
          {bill.paid > 0 && <div className="flex justify-between text-green-700 dark:text-green-400"><span>Paid</span><span className="tabular-nums">−{money(bill.paid)}</span></div>}
          <div className="flex justify-between border-t border-neutral-200 pt-1 font-bold dark:border-neutral-700"><span>{bill.outstanding > 0 ? 'Still to pay' : 'All paid'}</span><span className="tabular-nums">{money(bill.outstanding)}</span></div>
          {canPayOnline && bill.outstanding > 0 && <Button className="mt-2 w-full" onClick={() => onPay()}><CreditCard size={16} />Pay online · split the bill</Button>}
          {bill.invoices?.filter((i) => i.type === 'invoice').map((i) => <button key={i._id} onClick={() => onOpenInvoice(i._id)} className="mt-2 flex w-full items-center gap-2 text-left text-xs font-medium text-brand-700 underline dark:text-brand-400"><FileText size={14} />Bill {i.invoiceNo} · {money(i.grandTotal)}</button>)}
        </div>
      )}
      {!orders && !error && <div className="space-y-3"><Skeleton className="h-32" /><Skeleton className="h-32" /></div>}
      {error && !orders && <p className="py-8 text-center text-sm text-red-600">Could not load your orders. Check your connection.</p>}
      {orders?.length === 0 && <p className="py-10 text-center text-sm text-neutral-500">No orders yet. Pick something tasty from the menu!</p>}
      <div className="space-y-3">{orders?.map((o) => <OrderCard key={o._id} o={o} onCancel={onCancel} onPay={(x) => onPay(x._id)} canPayOnline={canPayOnline} onRated={onRated} />)}</div>
    </Sheet>
  );
}

// ---------------------------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------------------------
export default function CustomerApp() {
  const { token } = useParams();
  const dispatch = useDispatch();
  const cart = useSelector((s) => s.cart);
  const [ctx, setCtx] = useState(null);
  const [menu, setMenu] = useState(null);
  const [fatal, setFatal] = useState(null);
  const [lang, setLang] = useState(() => localStorage.getItem('rms-guest-lang') || 'en');
  const [q, setQ] = useState('');
  const [cat, setCat] = useState('all');
  const [vegOnly, setVegOnly] = useState(false);
  const [picked, setPicked] = useState(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [ordersOpen, setOrdersOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [bill, setBill] = useState(null);
  const [pay, setPay] = useState(null); // { orderIds } while the payment sheet is open
  const [closed, setClosed] = useState(null);
  const onSessionChange = useCallback(async (kind, e) => {
    if (kind === 'closed') { setClosed(e?.merged ? 'merged' : 'closed'); return; }
    try { setCtx(await join(token)); } catch { /* the table number refreshes on the next load */ }
  }, [token]);
  const { orders, live, error: ordersError, refresh } = useLiveOrders(!!ctx && !closed, { onSessionChange });

  const load = useCallback(async () => {
    setFatal(null);
    try {
      dispatch(hydrate(token));
      setCtx(await join(token));
      const m = await guestApi.menu();
      setMenu(m);
      dispatch(dropMissing(m.items.filter((i) => i.isAvailable).map((i) => i._id)));
    } catch (e) {
      setFatal(e?.response?.status === 404 ? 'This QR code is not valid any more. Please ask the staff for help.' : errorMessage(e, 'Could not open the menu. Please check your connection and try again.'));
    }
  }, [dispatch, token]);
  useEffect(() => { load(); }, [load]);
  const loadBill = useCallback(async () => { try { setBill(await payApi.bill()); } catch { /* the bill is optional information */ } }, []);
  useEffect(() => { if (ctx) loadBill(); }, [ctx, orders, loadBill]); // orders change live (payment events), so the bill follows
  useEffect(() => { localStorage.setItem('rms-guest-lang', lang); document.documentElement.lang = lang; }, [lang]);
  useEffect(() => { document.title = ctx ? `${ctx.restaurant.name} · Table ${ctx.table.number}` : 'Menu'; }, [ctx]);

  const cartCount = cart.lines.reduce((a, l) => a + l.quantity, 0);
  const itemsById = useMemo(() => Object.fromEntries((menu?.items || []).map((i) => [i._id, i])), [menu]);
  const cartEstimate = cart.lines.reduce((a, l) => { const it = itemsById[l.menuItem]; return it ? a + estimateUnit(it, l.size, l.addOns).unit * l.quantity : a; }, 0);

  const visible = useMemo(() => {
    if (!menu) return [];
    const s = q.trim().toLowerCase();
    return menu.items.filter((i) => (cat === 'all' || i.category === cat) && (!vegOnly || i.isVeg) && (!s || `${i.name} ${i.nameHi || ''} ${i.description || ''}`.toLowerCase().includes(s)));
  }, [menu, q, cat, vegOnly]);

  const sections = useMemo(() => {
    if (!menu) return [];
    const bestsellers = visible.filter((i) => i.isBestseller || i.isRecommended);
    const list = [];
    if (cat === 'all' && !q && bestsellers.length) list.push({ id: 'rec', name: 'Recommended', items: bestsellers });
    for (const c of menu.categories) { const items = visible.filter((i) => i.category === c._id); if (items.length) list.push({ id: c._id, name: dispName(c, lang), items }); }
    return list;
  }, [menu, visible, cat, q, lang]);

  const onAdd = (line) => { dispatch(addLine(line)); toast.success('Added to cart', { duration: 1200 }); };
  const quickAdd = (item) => {
    if (item.sizes.length > 0 || item.addOns.length > 0) { setPicked(item); return; }
    onAdd({ menuItem: item._id, addOns: [], quantity: 1 });
  };
  const onPlaced = async (order) => {
    setCartOpen(false); refresh(); await loadBill();
    if (order.paymentChoice === 'pay_now') { setOrdersOpen(true); setPay({ orderIds: [order._id] }); toast.success(`Order #${order.orderNo} placed — now pay to send it to the kitchen`); return; }
    setOrdersOpen(true); toast.success(`Order #${order.orderNo} placed!`);
  };
  const openInvoice = async (id) => {
    const w = window.open('', '_blank');
    try { const url = await payApi.invoiceUrl(id); if (w) w.location.href = url; else window.location.href = url; } catch (e) { w?.close(); toast.error(errorMessage(e, 'Could not open the bill')); }
  };
  const cancelOrder = async (o) => {
    if (!window.confirm(`Cancel order #${o.orderNo}?`)) return;
    try { await guestApi.cancel(o._id, 'Cancelled by guest'); toast.success('Order cancelled'); refresh(); } catch (e) { toast.error(errorMessage(e)); refresh(); }
  };
  const callStaff = async (type, label) => {
    try { await guestApi.request(type); toast.success(`${label} — staff have been notified`); setHelpOpen(false); } catch (e) { toast.error(errorMessage(e)); }
  };

  if (fatal) {
    return (
      <main className="grid min-h-dvh place-items-center bg-neutral-50 p-6 text-center dark:bg-neutral-950">
        <div className="max-w-sm"><UtensilsCrossed className="mx-auto mb-3 text-brand-500" size={36} /><h1 className="text-lg font-semibold">We couldn’t open the menu</h1><p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">{fatal}</p><Button className="mt-4" onClick={load}>Try again</Button></div>
      </main>
    );
  }

  if (closed) {
    return (
      <main className="grid min-h-dvh place-items-center bg-neutral-50 p-6 text-center dark:bg-neutral-950">
        <div className="max-w-sm"><UtensilsCrossed className="mx-auto mb-3 text-brand-500" size={36} />
          <h1 className="text-lg font-semibold">{closed === 'merged' ? 'Your table has been combined' : 'Thank you for dining with us'}</h1>
          <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">{closed === 'merged' ? 'The staff joined your table with another one. Please scan the QR code on your table again to keep ordering.' : 'This table has been closed. Scan the QR code again if you would like to order more.'}</p>
          <Button className="mt-4" onClick={() => { setClosed(null); load(); }}>{closed === 'merged' ? 'Continue' : 'Start a new order'}</Button></div>
      </main>
    );
  }

  const activeOrders = orders?.filter((o) => !['served', 'completed', 'cancelled'].includes(o.status)).length || 0;

  return (
    <div className="mx-auto min-h-dvh max-w-lg bg-neutral-50 pb-28 dark:bg-neutral-950">
      <header className="sticky top-0 z-30 border-b border-neutral-200 bg-white/95 backdrop-blur dark:border-neutral-800 dark:bg-neutral-900/95">
        <div className="flex items-center gap-3 px-4 py-3">
          {ctx?.restaurant.logo ? <img src={ctx.restaurant.logo} alt="" className="h-10 w-10 rounded-lg object-cover" /> : <span className="grid h-10 w-10 place-items-center rounded-lg bg-brand-500 text-white"><UtensilsCrossed size={20} /></span>}
          <div className="min-w-0 flex-1">
            {ctx ? <><h1 className="truncate text-base font-bold leading-tight">{ctx.restaurant.name}</h1><p className="text-xs text-neutral-500">Table {ctx.table.number}{ctx.branch.name ? ` · ${ctx.branch.name}` : ''}</p></> : <><Skeleton className="h-4 w-32" /><Skeleton className="mt-1 h-3 w-20" /></>}
          </div>
          {!live && ctx && <span title="Reconnecting…" className="text-amber-500"><WifiOff size={16} /></span>}
          <button onClick={() => setLang((l) => (l === 'en' ? 'hi' : 'en'))} className="inline-flex items-center gap-1 rounded-full border border-neutral-300 px-2.5 py-1 text-xs font-medium dark:border-neutral-700" aria-label="Switch language"><Languages size={14} />{lang === 'en' ? 'हिंदी' : 'English'}</button>
        </div>
        <div className="px-4 pb-2">
          <div className="relative"><Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-neutral-400" /><Input className="pl-9" placeholder={lang === 'hi' ? 'व्यंजन खोजें' : 'Search dishes'} aria-label="Search dishes" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        </div>
        <div className="flex items-center gap-2 overflow-x-auto px-4 pb-3" role="tablist" aria-label="Categories">
          <button onClick={() => setVegOnly((v) => !v)} aria-pressed={vegOnly} className={cn('inline-flex shrink-0 items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium', vegOnly ? 'border-green-600 bg-green-50 text-green-700 dark:bg-green-900/30 dark:text-green-300' : 'border-neutral-300 dark:border-neutral-700')}><Leaf size={13} />Veg</button>
          {[{ _id: 'all', name: lang === 'hi' ? 'सभी' : 'All' }, ...(menu?.categories || [])].map((c) => (
            <button key={c._id} role="tab" aria-selected={cat === c._id} onClick={() => setCat(c._id)} className={cn('shrink-0 rounded-full px-3 py-1 text-xs font-medium', cat === c._id ? 'bg-brand-500 text-white' : 'bg-neutral-100 dark:bg-neutral-800')}>{c._id === 'all' ? c.name : dispName(c, lang)}</button>
          ))}
        </div>
      </header>

      <main className="space-y-6 px-4 pt-4">
        {!menu && Array.from({ length: 4 }).map((_, i) => <div key={i} className="flex gap-3"><Skeleton className="h-24 w-24 shrink-0 rounded-xl" /><div className="flex-1 space-y-2"><Skeleton className="h-4 w-2/3" /><Skeleton className="h-3 w-full" /><Skeleton className="h-4 w-16" /></div></div>)}
        {menu && sections.length === 0 && <div className="py-16 text-center text-sm text-neutral-500"><Search className="mx-auto mb-2" />No dishes match your search.</div>}
        {sections.map((sec) => (
          <section key={sec.id} aria-labelledby={`sec-${sec.id}`}>
            <h2 id={`sec-${sec.id}`} className="mb-3 text-lg font-bold">{sec.name}</h2>
            <ul className="space-y-3">
              {sec.items.map((i) => {
                const { unit, before } = estimateUnit(i, defaultSize(i), []);
                const inCart = cart.lines.filter((l) => l.menuItem === i._id).reduce((a, l) => a + l.quantity, 0);
                return (
                  <li key={i._id} className={cn('flex gap-3 rounded-2xl bg-white p-3 shadow-sm dark:bg-neutral-900', !i.isAvailable && 'opacity-60')}>
                    <button className="relative h-24 w-24 shrink-0 overflow-hidden rounded-xl bg-neutral-100 dark:bg-neutral-800" onClick={() => setPicked(i)} aria-label={`View ${i.name}`}>
                      {i.images?.[0]?.url ? <img src={i.images[0].url} alt="" loading="lazy" className="h-full w-full object-cover" /> : <UtensilsCrossed className="m-auto h-full text-neutral-300" size={28} />}
                      {!i.isAvailable && <span className="absolute inset-0 grid place-items-center bg-black/55 text-xs font-semibold text-white">Sold out</span>}
                    </button>
                    <div className="flex min-w-0 flex-1 flex-col">
                      <div className="flex items-start gap-1.5"><VegDot veg={i.isVeg} /><h3 className="text-sm font-semibold leading-tight">{dispName(i, lang)}</h3></div>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        {i.isBestseller && <Badge tone="brand">Bestseller</Badge>}
                        {i.rating?.count > 0 && <span className="inline-flex items-center gap-0.5 text-xs text-neutral-500"><Star size={12} className="fill-amber-400 text-amber-400" />{i.rating.average?.toFixed?.(1)}</span>}
                        {i.prepTimeMin && <span className="inline-flex items-center gap-0.5 text-xs text-neutral-500"><Timer size={12} />{i.prepTimeMin}m</span>}
                      </div>
                      {i.description && <p className="mt-1 line-clamp-2 text-xs text-neutral-500">{i.description}</p>}
                      <div className="mt-auto flex items-center justify-between pt-2">
                        <p className="text-sm font-bold tabular-nums">{i.sizes.length > 0 && <span className="mr-1 text-xs font-normal text-neutral-500">from</span>}{money(unit)} {before !== unit && <span className="text-xs font-normal text-neutral-400 line-through">{money(before)}</span>}</p>
                        <Button size="sm" variant={inCart ? 'outline' : 'default'} disabled={!i.isAvailable} onClick={() => quickAdd(i)}>{inCart ? `Add more (${inCart})` : 'Add'}</Button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-40 mx-auto max-w-lg border-t border-neutral-200 bg-white/95 p-3 backdrop-blur dark:border-neutral-800 dark:bg-neutral-900/95" aria-label="Order actions" style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}>
        <div className="flex gap-2">
          <Button variant="outline" className="relative px-3" aria-label="Call staff" onClick={() => setHelpOpen(true)}><BellRing size={18} /></Button>
          <Button variant="outline" className="relative flex-1 whitespace-nowrap px-2" onClick={() => setOrdersOpen(true)}><Receipt size={18} />Orders{activeOrders > 0 && <span className="ml-1 rounded-full bg-brand-500 px-1.5 text-xs text-white">{activeOrders}</span>}</Button>
          <Button className="min-w-0 flex-[1.6] whitespace-nowrap" disabled={!menu} onClick={() => setCartOpen(true)}><ShoppingBag size={18} /><span className="truncate">{cartCount > 0 ? `Cart (${cartCount}) · ${money(cartEstimate)}` : 'Cart'}</span></Button>
        </div>
      </nav>

      <ItemSheet item={picked} lang={lang} onClose={() => setPicked(null)} onAdd={onAdd} />
      {menu && <CartSheet open={cartOpen} onClose={() => setCartOpen(false)} menu={menu} lang={lang} onPlaced={onPlaced} />}
      <OrdersSheet open={ordersOpen} onClose={() => setOrdersOpen(false)} orders={orders} error={ordersError} onCancel={cancelOrder} bill={bill} onPay={(id) => setPay({ orderIds: id ? [id] : undefined })} onOpenInvoice={openInvoice} onRated={refresh} />
      <PaymentSheet open={!!pay} bill={bill} preselect={pay?.orderIds} onClose={() => { setPay(null); refresh(); loadBill(); }} onChanged={async () => { await Promise.all([refresh(), loadBill()]); }} />
      <Sheet open={helpOpen} onClose={() => setHelpOpen(false)} title="How can we help?">
        <div className="grid grid-cols-2 gap-3">
          {[['waiter', 'Call waiter', BellRing], ['water', 'Request water', Droplets], ['bill', 'Request bill', Receipt], ['assistance', 'Need assistance', HandHelping]].map(([type, label, Icon]) => (
            <button key={type} onClick={() => callStaff(type, label)} className="flex flex-col items-center gap-2 rounded-xl border border-neutral-200 p-4 text-sm font-medium hover:border-brand-500 hover:bg-brand-50 dark:border-neutral-700 dark:hover:bg-brand-500/10"><Icon className="text-brand-500" />{label}</button>
          ))}
        </div>
        <p className="mt-3 flex items-center gap-1 text-xs text-neutral-500"><ChevronLeft size={12} className="hidden" />A staff member will be with you shortly.</p>
      </Sheet>
    </div>
  );
}
