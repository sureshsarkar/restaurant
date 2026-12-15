import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, BookOpen, Boxes, Check, PackagePlus, Plus, RefreshCw, Trash2, Truck } from 'lucide-react';
import { PERMISSIONS as P } from '@rms/shared';
import { inventoryApi } from '@/services/api';
import { useBranch } from '@/features/branch/BranchContext';
import { useAuth } from '@/hooks/useAuth';
import { errorMessage } from '@/utils/errors';
import { money } from '@/utils/customerFormat';
import { paiseToRupees, rupeesToPaise } from '@/utils/money';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { Tabs, fmtDate, fmtDateTime } from '@/components/ui/tabs';

const UNITS = ['kg', 'g', 'l', 'ml', 'pcs'];
const STATUS = { ok: ['green', 'In stock'], low: ['brand', 'Low'], out: ['red', 'Out'] };
const MOVE = { purchase: ['green', 'Purchase'], consumption: ['neutral', 'Used'], adjustment: ['brand', 'Adjusted'], wastage: ['red', 'Wasted'] };
const qty = (n) => (Number.isInteger(n) ? n : Number(n.toFixed(3)));

function useLoad(fn, deps) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async () => { try { setData(await fn()); setError(null); } catch (e) { setError(errorMessage(e)); } }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setData(null); load(); }, [load]);
  return { data, error, reload: load };
}
const Loading = () => <div className="space-y-2">{[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div>;

// ---------------------------------------------------------------------------------------------
function IngredientDialog({ ing, suppliers, onClose, onSaved }) {
  const isNew = !ing?._id;
  const [f, setF] = useState({ name: '', unit: 'kg', price: '', supplier: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (ing) setF({ name: ing.name || '', unit: ing.unit || 'kg', price: ing.purchasePrice ? paiseToRupees(ing.purchasePrice) : '', supplier: ing.supplier?._id || ing.supplier || '' }); }, [ing]);
  if (!ing) return null;
  const save = async () => {
    setBusy(true);
    try {
      const body = { name: f.name.trim(), unit: f.unit, purchasePrice: f.price ? rupeesToPaise(f.price) : 0, supplier: f.supplier || null };
      if (isNew) await inventoryApi.createIngredient(body); else await inventoryApi.updateIngredient(ing._id, body);
      toast.success(isNew ? 'Ingredient added' : 'Ingredient updated'); onSaved(); onClose();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title={isNew ? 'New ingredient' : `Edit ${ing.name}`} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!f.name.trim()} onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="Name" htmlFor="i-name"><Input id="i-name" value={f.name} maxLength={80} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Mozzarella" /></Field></div>
        <Field label="Unit" htmlFor="i-unit"><Select id="i-unit" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })}>{UNITS.map((u) => <option key={u}>{u}</option>)}</Select></Field>
        <Field label={`Price per ${f.unit} (₹)`} htmlFor="i-price"><Input id="i-price" inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
        <div className="sm:col-span-2"><Field label="Usual supplier" htmlFor="i-sup"><Select id="i-sup" value={f.supplier} onChange={(e) => setF({ ...f, supplier: e.target.value })}><option value="">None</option>{suppliers.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}</Select></Field></div>
      </div>
    </Dialog>
  );
}

/** Stock count correction, wastage and the low-stock level for one ingredient. */
function StockDialog({ row, branchId, canManage, onClose, onSaved }) {
  const [mode, setMode] = useState(canManage ? 'adjust' : 'waste');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [level, setLevel] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (row) { setValue(''); setReason(''); setLevel(String(row.reorderLevel || '')); setMode(canManage ? 'adjust' : 'waste'); } }, [row, canManage]);
  if (!row) return null;
  const u = row.ingredient.unit;
  const run = async () => {
    setBusy(true);
    try {
      if (mode === 'adjust') await inventoryApi.adjust({ branch: branchId, ingredient: row.ingredient._id, newQuantity: Number(value), reason: reason.trim() });
      else if (mode === 'waste') await inventoryApi.wastage({ branch: branchId, ingredient: row.ingredient._id, quantity: Number(value), reason: reason.trim() });
      else await inventoryApi.setReorder(row.ingredient._id, branchId, Number(level) || 0);
      toast.success('Saved'); onSaved(); onClose();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const ok = mode === 'level' ? level !== '' : value !== '' && Number(value) >= 0 && reason.trim().length >= 3;
  return (
    <Dialog open onClose={onClose} title={row.ingredient.name} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!ok} onClick={run}>Save</Button></>}>
      <p className="mb-3 text-sm text-neutral-500">On hand: <b>{qty(row.quantity)} {u}</b>{row.reorderLevel > 0 && <> · alert at {qty(row.reorderLevel)} {u}</>}</p>
      <div className="mb-3 flex gap-2">
        {canManage && <Button size="sm" variant={mode === 'adjust' ? 'default' : 'outline'} onClick={() => setMode('adjust')}>Recount</Button>}
        <Button size="sm" variant={mode === 'waste' ? 'default' : 'outline'} onClick={() => setMode('waste')}>Wastage</Button>
        {canManage && <Button size="sm" variant={mode === 'level' ? 'default' : 'outline'} onClick={() => setMode('level')}>Low-stock level</Button>}
      </div>
      {mode === 'level' ? (
        <Field label={`Alert when stock falls to (${u})`} htmlFor="s-level"><Input id="s-level" inputMode="decimal" value={level} onChange={(e) => setLevel(e.target.value)} /></Field>
      ) : (
        <div className="space-y-3">
          <Field label={mode === 'adjust' ? `Counted quantity (${u})` : `Quantity wasted (${u})`} htmlFor="s-qty"><Input id="s-qty" inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} /></Field>
          <Field label="Reason" htmlFor="s-reason"><Input id="s-reason" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} placeholder={mode === 'adjust' ? 'Monthly stocktake' : 'Expired / dropped / burnt'} /></Field>
        </div>
      )}
    </Dialog>
  );
}

function StockTab({ branchId, canManage, suppliers }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const { data, error, reload } = useLoad(() => inventoryApi.stock({ branch: branchId, search: search || undefined, status: status || undefined }), [branchId, search, status]);
  const [edit, setEdit] = useState(null);
  const [stock, setStock] = useState(null);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Input aria-label="Search ingredients" className="max-w-xs" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select aria-label="Filter" className="w-40" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All</option><option value="attention">Needs attention</option><option value="low">Low</option><option value="out">Out of stock</option></Select>
        <div className="ml-auto flex gap-2"><Button variant="outline" size="icon" aria-label="Refresh" onClick={reload}><RefreshCw className="h-4 w-4" /></Button>{canManage && <Button onClick={() => setEdit({})}><Plus className="h-4 w-4" /> Ingredient</Button>}</div>
      </div>
      {data && <div className="grid gap-3 sm:grid-cols-4">{[['Ingredients', data.summary.items], ['Low stock', data.summary.low], ['Out of stock', data.summary.out], ['Stock value', money(data.summary.value)]].map(([l, v]) => <Card key={l} className="p-3"><p className="text-xs text-neutral-500">{l}</p><p className="text-xl font-bold">{v}</p></Card>)}</div>}
      {error ? <ErrorState message={error} onRetry={reload} /> : !data ? <Loading /> : data.rows.length === 0 ? <EmptyState icon={Boxes} title="No ingredients yet" description="Add the raw materials you buy, then record a purchase to put stock on the shelf." action={canManage && <Button onClick={() => setEdit({})}><Plus className="h-4 w-4" /> Add ingredient</Button>} /> : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-sm">
            <thead><tr className="border-b text-left text-xs text-neutral-500 dark:border-neutral-800"><th className="p-3">Ingredient</th><th className="p-3 text-right">On hand</th><th className="p-3 text-right">Alert at</th><th className="p-3 text-right">Value</th><th className="p-3">Next expiry</th><th className="p-3">Status</th><th className="p-3" /></tr></thead>
            <tbody>{data.rows.map((r) => (
              <tr key={r.ingredient._id} className="border-b last:border-0 dark:border-neutral-800">
                <td className="p-3 font-medium">{r.ingredient.name}{!r.ingredient.isActive && <Badge className="ml-2">Archived</Badge>}</td>
                <td className="p-3 text-right tabular-nums">{qty(r.quantity)} {r.ingredient.unit}</td>
                <td className="p-3 text-right tabular-nums text-neutral-500">{r.reorderLevel ? `${qty(r.reorderLevel)} ${r.ingredient.unit}` : '—'}</td>
                <td className="p-3 text-right tabular-nums">{money(r.value)}</td>
                <td className="p-3">{r.nextExpiry ? <span className={r.expired ? 'font-medium text-red-600' : ''}>{fmtDate(r.nextExpiry)}{r.expired && ' (expired)'}</span> : '—'}</td>
                <td className="p-3"><Badge tone={STATUS[r.status][0]}>{STATUS[r.status][1]}</Badge></td>
                <td className="p-3 text-right"><Button size="sm" variant="outline" onClick={() => setStock(r)}>Stock</Button>{canManage && <Button size="sm" variant="ghost" onClick={() => setEdit(r.ingredient)}>Edit</Button>}</td>
              </tr>))}</tbody>
          </table>
        </Card>
      )}
      <IngredientDialog ing={edit} suppliers={suppliers} onClose={() => setEdit(null)} onSaved={reload} />
      <StockDialog row={stock} branchId={branchId} canManage={canManage} onClose={() => setStock(null)} onSaved={reload} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
function SupplierDialog({ sup, onClose, onSaved }) {
  const [f, setF] = useState({});
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (sup) setF({ name: sup.name || '', contactPerson: sup.contactPerson || '', phone: sup.phone || '', email: sup.email || '', gstin: sup.gstin || '', address: sup.address || '' }); }, [sup]);
  if (!sup) return null;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setBusy(true);
    try {
      const body = Object.fromEntries(Object.entries({ ...f, name: f.name.trim() }).filter(([k, v]) => k === 'name' || v !== '' || sup._id));
      await inventoryApi.saveSupplier(sup._id, body);
      toast.success('Supplier saved'); onSaved(); onClose();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open onClose={onClose} title={sup._id ? `Edit ${sup.name}` : 'New supplier'} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!f.name?.trim()} onClick={save}>Save</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2"><Field label="Name" htmlFor="sp-name"><Input id="sp-name" value={f.name || ''} onChange={set('name')} /></Field></div>
        <Field label="Contact person" htmlFor="sp-c"><Input id="sp-c" value={f.contactPerson || ''} onChange={set('contactPerson')} /></Field>
        <Field label="Phone" htmlFor="sp-p"><Input id="sp-p" value={f.phone || ''} onChange={set('phone')} /></Field>
        <Field label="Email" htmlFor="sp-e"><Input id="sp-e" type="email" value={f.email || ''} onChange={set('email')} /></Field>
        <Field label="GSTIN" htmlFor="sp-g"><Input id="sp-g" className="uppercase" maxLength={15} value={f.gstin || ''} onChange={(e) => setF({ ...f, gstin: e.target.value.toUpperCase() })} /></Field>
        <div className="sm:col-span-2"><Field label="Address" htmlFor="sp-a"><Input id="sp-a" value={f.address || ''} onChange={set('address')} /></Field></div>
      </div>
    </Dialog>
  );
}

function SuppliersTab({ canManage, suppliers, reload }) {
  const [edit, setEdit] = useState(null);
  return (
    <div className="space-y-4">
      {canManage && <div className="flex justify-end"><Button onClick={() => setEdit({})}><Plus className="h-4 w-4" /> Supplier</Button></div>}
      {!suppliers.length ? <EmptyState icon={Truck} title="No suppliers yet" description="Add the people you buy from, then raise purchase orders against them." /> : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{suppliers.map((s) => (
          <Card key={s._id} className="p-4">
            <div className="flex items-start justify-between gap-2"><p className="font-semibold">{s.name}</p>{canManage && <Button size="sm" variant="ghost" onClick={() => setEdit(s)}>Edit</Button>}</div>
            <p className="mt-1 text-sm text-neutral-500">{[s.contactPerson, s.phone].filter(Boolean).join(' · ') || 'No contact details'}</p>
            {s.email && <p className="text-sm text-neutral-500">{s.email}</p>}
            {s.gstin && <p className="mt-1 text-xs text-neutral-500">GSTIN {s.gstin}</p>}
          </Card>))}</div>
      )}
      <SupplierDialog sup={edit} onClose={() => setEdit(null)} onSaved={reload} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
const BLANK_LINE = { ingredient: '', quantity: '', price: '', expiry: '' };

function PurchaseDialog({ open, branchId, suppliers, ingredients, onClose, onSaved }) {
  const [supplier, setSupplier] = useState('');
  const [lines, setLines] = useState([BLANK_LINE]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setSupplier(suppliers[0]?._id || ''); setLines([BLANK_LINE]); setNote(''); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return null;
  const setLine = (i, patch) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const valid = supplier && lines.every((l) => l.ingredient && Number(l.quantity) > 0 && l.price !== '');
  const total = lines.reduce((a, l) => a + Math.round((Number(l.quantity) || 0) * rupeesToPaise(l.price || 0)), 0);
  const save = async (status) => {
    setBusy(true);
    try {
      await inventoryApi.createPurchase({
        branch: branchId, supplier, status, note: note.trim() || undefined,
        lines: lines.map((l) => ({ ingredient: l.ingredient, quantity: Number(l.quantity), unitPrice: rupeesToPaise(l.price), ...(l.expiry && { expiryDate: new Date(`${l.expiry}T00:00:00`).toISOString() }) })),
      });
      toast.success(status === 'ordered' ? 'Purchase order placed' : 'Draft saved'); onSaved(); onClose();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <Dialog open wide onClose={onClose} title="New purchase order" footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button variant="outline" loading={busy} disabled={!valid} onClick={() => save('draft')}>Save draft</Button><Button loading={busy} disabled={!valid} onClick={() => save('ordered')}>Place order</Button></>}>
      <div className="space-y-3">
        <Field label="Supplier" htmlFor="po-sup"><Select id="po-sup" value={supplier} onChange={(e) => setSupplier(e.target.value)}>{!suppliers.length && <option value="">Add a supplier first</option>}{suppliers.map((s) => <option key={s._id} value={s._id}>{s.name}</option>)}</Select></Field>
        <div className="space-y-2">
          {lines.map((l, i) => {
            const ing = ingredients.find((x) => x._id === l.ingredient);
            return (
              <div key={i} className="grid grid-cols-[1fr_90px_100px_130px_32px] items-end gap-2">
                <Field label={i === 0 ? 'Ingredient' : undefined}>
                  <Select aria-label="Ingredient" value={l.ingredient} onChange={(e) => { const x = ingredients.find((y) => y._id === e.target.value); setLine(i, { ingredient: e.target.value, price: l.price || (x?.purchasePrice ? paiseToRupees(x.purchasePrice) : '') }); }}>
                    <option value="">Choose…</option>{ingredients.map((x) => <option key={x._id} value={x._id}>{x.name} ({x.unit})</option>)}
                  </Select>
                </Field>
                <Field label={i === 0 ? `Qty${ing ? ` (${ing.unit})` : ''}` : undefined}><Input aria-label="Quantity" inputMode="decimal" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} /></Field>
                <Field label={i === 0 ? 'Price ₹' : undefined}><Input aria-label="Unit price" inputMode="decimal" value={l.price} onChange={(e) => setLine(i, { price: e.target.value })} /></Field>
                <Field label={i === 0 ? 'Expires' : undefined}><Input aria-label="Expiry date" type="date" value={l.expiry} onChange={(e) => setLine(i, { expiry: e.target.value })} /></Field>
                <Button variant="ghost" size="icon" aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
              </div>
            );
          })}
          <Button variant="outline" size="sm" onClick={() => setLines([...lines, BLANK_LINE])}><Plus className="h-3.5 w-3.5" /> Add line</Button>
        </div>
        <Field label="Note" htmlFor="po-note"><Input id="po-note" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></Field>
        <p className="text-right text-sm font-semibold">Total {money(total)}</p>
      </div>
    </Dialog>
  );
}

const PO_TONE = { draft: 'neutral', ordered: 'brand', received: 'green', cancelled: 'red' };

function PurchasesTab({ branchId, canManage, suppliers, ingredients, onReceived }) {
  const [status, setStatus] = useState('');
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [view, setView] = useState(null);
  const { data, error, reload } = useLoad(() => inventoryApi.purchases({ branch: branchId, status: status || undefined, limit: 50 }), [branchId, status]);
  const act = async (po, action, label) => {
    setBusyId(po._id);
    try { await inventoryApi.purchaseAction(po._id, action); toast.success(label); reload(); if (action === 'receive') onReceived(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusyId(null); }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Select aria-label="Status" className="w-40" value={status} onChange={(e) => setStatus(e.target.value)}><option value="">All orders</option>{['draft', 'ordered', 'received', 'cancelled'].map((s) => <option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>)}</Select>
        {canManage && <Button className="ml-auto" onClick={() => setOpen(true)}><PackagePlus className="h-4 w-4" /> New purchase order</Button>}
      </div>
      {error ? <ErrorState message={error} onRetry={reload} /> : !data ? <Loading /> : data.data.length === 0 ? <EmptyState icon={Truck} title="No purchase orders" description="Raise one to order stock; receiving it adds the stock, expiry dates and latest prices." /> : (
        <div className="space-y-2">{data.data.map((po) => (
          <Card key={po._id} className="flex flex-wrap items-center gap-3 p-3">
            <button type="button" className="min-w-0 flex-1 text-left" onClick={() => setView(po)}>
              <p className="flex items-center gap-2 font-semibold">{po.poNumber} <Badge tone={PO_TONE[po.status]} className="capitalize">{po.status}</Badge></p>
              <p className="truncate text-sm text-neutral-500">{po.supplier?.name} · {po.lines.length} item{po.lines.length > 1 ? 's' : ''} · {fmtDate(po.createdAt)}</p>
            </button>
            <p className="font-semibold tabular-nums">{money(po.total)}</p>
            {canManage && po.status === 'draft' && <Button size="sm" variant="outline" loading={busyId === po._id} onClick={() => act(po, 'order', 'Order placed')}>Place order</Button>}
            {canManage && po.status === 'ordered' && <Button size="sm" loading={busyId === po._id} onClick={() => act(po, 'receive', 'Stock received')}><Check className="h-3.5 w-3.5" /> Receive</Button>}
            {canManage && ['draft', 'ordered'].includes(po.status) && <Button size="sm" variant="ghost" disabled={busyId === po._id} onClick={() => act(po, 'cancel', 'Order cancelled')}>Cancel</Button>}
          </Card>))}</div>
      )}
      <PurchaseDialog open={open} branchId={branchId} suppliers={suppliers} ingredients={ingredients} onClose={() => setOpen(false)} onSaved={reload} />
      <Dialog open={!!view} onClose={() => setView(null)} title={view?.poNumber || ''}>
        {view && (
          <div className="space-y-2 text-sm">
            <p className="text-neutral-500">{view.supplier?.name} · {view.status}{view.note ? ` · ${view.note}` : ''}</p>
            <ul className="divide-y dark:divide-neutral-800">{view.lines.map((l, i) => <li key={i} className="flex justify-between py-1.5"><span>{l.ingredient?.name} × {qty(l.quantity)} {l.ingredient?.unit}{l.expiryDate && <span className="text-neutral-500"> · exp {fmtDate(l.expiryDate)}</span>}</span><span className="tabular-nums">{money(l.lineTotal)}</span></li>)}</ul>
            <p className="text-right font-semibold">Total {money(view.total)}</p>
          </div>
        )}
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
const BLANK_RLINE = { ingredient: '', quantity: '', size: '' };

function RecipeDialog({ target, ingredients, onClose, onSaved }) {
  const [info, setInfo] = useState(null);
  const [lines, setLines] = useState([]);
  const [deductAt, setDeductAt] = useState('preparing');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!target) return undefined;
    let live = true;
    setInfo(null);
    inventoryApi.recipe(target._id).then((d) => {
      if (!live) return;
      setInfo(d); setDeductAt(d.recipe?.deductAt || 'preparing');
      setLines(d.recipe?.lines?.length ? d.recipe.lines.map((l) => ({ ingredient: l.ingredient, quantity: String(l.quantity), size: l.size || '' })) : [BLANK_RLINE]);
    }).catch((e) => toast.error(errorMessage(e)));
    return () => { live = false; };
  }, [target]);
  if (!target) return null;
  const setLine = (i, p) => setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...p } : l)));
  const valid = lines.length > 0 && lines.every((l) => l.ingredient && Number(l.quantity) > 0);
  const save = async () => {
    setBusy(true);
    try {
      await inventoryApi.saveRecipe(target._id, { deductAt, lines: lines.map((l) => ({ ingredient: l.ingredient, quantity: Number(l.quantity), ...(l.size && { size: l.size }) })) });
      toast.success('Recipe saved'); onSaved(); onClose();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const remove = async () => { setBusy(true); try { await inventoryApi.deleteRecipe(target._id); toast.success('Recipe removed'); onSaved(); onClose(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); } };
  return (
    <Dialog open wide onClose={onClose} title={`Recipe: ${target.name}`} footer={<>{info?.recipe && <Button variant="ghost" className="mr-auto text-red-600" disabled={busy} onClick={remove}>Remove recipe</Button>}<Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!valid} onClick={save}>Save recipe</Button></>}>
      {!info ? <Loading /> : (
        <div className="space-y-3">
          <p className="text-sm text-neutral-500">Quantities are for <b>one</b> dish. Pick a size to use a line only for that size (a Large pizza uses more cheese than a Small).</p>
          <Field label="Take stock when the order is" htmlFor="r-at"><Select id="r-at" value={deductAt} onChange={(e) => setDeductAt(e.target.value)}><option value="confirmed">Accepted by the kitchen</option><option value="preparing">Being prepared</option><option value="ready">Ready to serve</option></Select></Field>
          {lines.map((l, i) => {
            const ing = ingredients.find((x) => x._id === l.ingredient);
            return (
              <div key={i} className="grid grid-cols-[1fr_100px_120px_32px] items-end gap-2">
                <Select aria-label="Ingredient" value={l.ingredient} onChange={(e) => setLine(i, { ingredient: e.target.value })}><option value="">Ingredient…</option>{ingredients.map((x) => <option key={x._id} value={x._id}>{x.name}</option>)}</Select>
                <div className="relative"><Input aria-label="Quantity" inputMode="decimal" placeholder="Qty" value={l.quantity} onChange={(e) => setLine(i, { quantity: e.target.value })} />{ing && <span className="pointer-events-none absolute right-2 top-2.5 text-xs text-neutral-400">{ing.unit}</span>}</div>
                <Select aria-label="Size" value={l.size} onChange={(e) => setLine(i, { size: e.target.value })}><option value="">Any size</option>{info.sizes.map((s) => <option key={s}>{s}</option>)}</Select>
                <Button variant="ghost" size="icon" aria-label="Remove line" disabled={lines.length === 1} onClick={() => setLines((ls) => ls.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
              </div>
            );
          })}
          <Button variant="outline" size="sm" onClick={() => setLines([...lines, BLANK_RLINE])}><Plus className="h-3.5 w-3.5" /> Add ingredient</Button>
        </div>
      )}
    </Dialog>
  );
}

function RecipesTab({ canManage, ingredients }) {
  const { data, error, reload } = useLoad(() => inventoryApi.recipes(), []);
  const [edit, setEdit] = useState(null);
  const [search, setSearch] = useState('');
  const rows = useMemo(() => (data || []).filter((r) => r.menuItem.name.toLowerCase().includes(search.toLowerCase())), [data, search]);
  return (
    <div className="space-y-4">
      <Input aria-label="Search dishes" className="max-w-xs" placeholder="Search dishes…" value={search} onChange={(e) => setSearch(e.target.value)} />
      {error ? <ErrorState message={error} onRetry={reload} /> : !data ? <Loading /> : rows.length === 0 ? <EmptyState icon={BookOpen} title="No dishes found" /> : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{rows.map((r) => (
          <Card key={r.menuItem._id} className="p-4">
            <div className="flex items-start justify-between gap-2"><p className="font-semibold">{r.menuItem.name}</p>{r.recipe ? <Badge tone="green">{r.recipe.lines.length} ingredient{r.recipe.lines.length > 1 ? 's' : ''}</Badge> : <Badge>No recipe</Badge>}</div>
            {r.recipe && <p className="mt-1 line-clamp-2 text-xs text-neutral-500">{r.recipe.lines.map((l) => `${l.name} ${qty(l.quantity)}${l.unit}${l.size ? ` (${l.size})` : ''}`).join(', ')}</p>}
            {canManage && <Button className="mt-3" size="sm" variant="outline" onClick={() => setEdit(r.menuItem)}>{r.recipe ? 'Edit recipe' : 'Add recipe'}</Button>}
          </Card>))}</div>
      )}
      <RecipeDialog target={edit} ingredients={ingredients} onClose={() => setEdit(null)} onSaved={reload} />
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
function ActivityTab({ branchId }) {
  const [type, setType] = useState('');
  const [page, setPage] = useState(1);
  const [days, setDays] = useState(30);
  const moves = useLoad(() => inventoryApi.movements({ branch: branchId, type: type || undefined, page, limit: 20 }), [branchId, type, page]);
  const cons = useLoad(() => inventoryApi.consumption({ branch: branchId, from: new Date(Date.now() - days * 86400_000).toISOString() }), [branchId, days]);
  const exp = useLoad(() => inventoryApi.expiry({ branch: branchId, days: 14 }), [branchId]);
  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Ingredient usage</h2><Select aria-label="Period" className="w-36" value={days} onChange={(e) => setDays(Number(e.target.value))}><option value={7}>Last 7 days</option><option value={30}>Last 30 days</option><option value={90}>Last 90 days</option></Select></div>
        {cons.error ? <ErrorState message={cons.error} onRetry={cons.reload} /> : !cons.data ? <Loading /> : cons.data.items.length === 0 ? <EmptyState icon={Boxes} title="Nothing used yet" description="Usage appears as dishes with recipes are prepared." /> : (
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead><tr className="border-b text-left text-xs text-neutral-500 dark:border-neutral-800"><th className="p-3">Ingredient</th><th className="p-3 text-right">Bought</th><th className="p-3 text-right">Used</th><th className="p-3 text-right">Wasted</th><th className="p-3 text-right">Short</th><th className="p-3 text-right">Cost of use</th></tr></thead>
              <tbody>{cons.data.items.map((i) => <tr key={i.ingredient._id} className="border-b last:border-0 dark:border-neutral-800"><td className="p-3 font-medium">{i.ingredient.name}</td><td className="p-3 text-right tabular-nums">{qty(i.purchased)} {i.ingredient.unit}</td><td className="p-3 text-right tabular-nums">{qty(i.consumed)} {i.ingredient.unit}</td><td className="p-3 text-right tabular-nums">{i.wasted ? `${qty(i.wasted)} ${i.ingredient.unit}` : '—'}</td><td className="p-3 text-right tabular-nums">{i.shortfall ? <span className="text-red-600">{qty(i.shortfall)}</span> : '—'}</td><td className="p-3 text-right tabular-nums">{money(i.consumedCost)}</td></tr>)}</tbody>
              <tfoot><tr className="font-semibold"><td className="p-3" colSpan={5}>Total cost of ingredients used · wasted {money(cons.data.totals.wastedCost)}</td><td className="p-3 text-right tabular-nums">{money(cons.data.totals.consumedCost)}</td></tr></tfoot>
            </table>
          </Card>
        )}
        <p className="text-xs text-neutral-500">“Short” is stock a recipe needed that was not on the shelf: it is recorded instead of going negative. A recurring shortfall usually means purchases were not entered.</p>
      </section>
      <section className="space-y-2">
        <h2 className="flex items-center gap-2 font-semibold"><AlertTriangle className="h-4 w-4 text-amber-500" aria-hidden /> Expiring within 14 days</h2>
        {!exp.data ? <Skeleton className="h-16 w-full" /> : exp.data.items.length === 0 ? <p className="text-sm text-neutral-500">Nothing is about to expire.</p> : (
          <Card><ul className="divide-y dark:divide-neutral-800">{exp.data.items.map((b, i) => <li key={i} className="flex items-center justify-between p-3 text-sm"><span className="font-medium">{b.ingredient?.name} <span className="font-normal text-neutral-500">{qty(b.quantity)} {b.ingredient?.unit}</span></span><span className={b.expired ? 'font-medium text-red-600' : 'text-amber-600'}>{b.expired ? 'Expired ' : 'Expires '}{fmtDate(b.expiryDate)}</span></li>)}</ul></Card>
        )}
      </section>
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2"><h2 className="font-semibold">Stock movements</h2><Select aria-label="Type" className="w-40" value={type} onChange={(e) => { setType(e.target.value); setPage(1); }}><option value="">All</option>{Object.entries(MOVE).map(([k, [, l]]) => <option key={k} value={k}>{l}</option>)}</Select></div>
        {moves.error ? <ErrorState message={moves.error} onRetry={moves.reload} /> : !moves.data ? <Loading /> : moves.data.data.length === 0 ? <EmptyState icon={Boxes} title="No movements yet" /> : (
          <Card>
            <ul className="divide-y dark:divide-neutral-800">{moves.data.data.map((m) => (
              <li key={m._id} className="flex flex-wrap items-center gap-2 p-3 text-sm">
                <Badge tone={MOVE[m.type][0]}>{MOVE[m.type][1]}</Badge><span className="font-medium">{m.ingredient?.name}</span>
                <span className={m.quantity < 0 ? 'text-red-600' : 'text-green-700'}>{m.quantity > 0 ? '+' : ''}{qty(m.quantity)} {m.ingredient?.unit}</span>
                {m.shortfall > 0 && <span className="text-xs text-red-600">({qty(m.shortfall)} short)</span>}
                <span className="text-neutral-500">→ {qty(m.balanceAfter)}</span>
                <span className="ml-auto text-xs text-neutral-500">{m.note ? `${m.note} · ` : ''}{m.by ? `${m.by} · ` : ''}{fmtDateTime(m.at)}</span>
              </li>))}</ul>
          </Card>
        )}
        {moves.data && moves.data.meta.pages > 1 && <div className="flex items-center justify-center gap-3 text-sm"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><span>Page {page} of {moves.data.meta.pages}</span><Button size="sm" variant="outline" disabled={page >= moves.data.meta.pages} onClick={() => setPage(page + 1)}>Next</Button></div>}
      </section>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
export default function Inventory() {
  const { branch } = useBranch();
  const { can } = useAuth();
  const canManage = can(P.INVENTORY_MANAGE);
  const [tab, setTab] = useState('stock');
  const [rev, setRev] = useState(0); // bump to refresh stock after a purchase is received
  const sup = useLoad(() => inventoryApi.suppliers(false), [rev]);
  const ings = useLoad(() => (branch ? inventoryApi.stock({ branch: branch._id }).then((d) => d.rows.map((r) => r.ingredient).filter((i) => i.isActive)) : []), [branch?._id, rev]);
  if (!branch) return <EmptyState icon={Boxes} title="Choose a branch" />;
  const suppliers = sup.data || [];
  const ingredients = ings.data || [];
  return (
    <div className="space-y-5">
      <div><h1 className="text-2xl font-bold">Inventory</h1><p className="text-sm text-neutral-500">Stock for {branch.name}. Recipes take stock off the shelf automatically as dishes are prepared.</p></div>
      <Tabs value={tab} onChange={setTab} tabs={[['stock', 'Stock'], ['purchases', 'Purchase orders'], ['suppliers', 'Suppliers'], ['recipes', 'Recipes'], ['activity', 'Usage & reports']]} />
      {tab === 'stock' && <StockTab key={`${branch._id}-${rev}`} branchId={branch._id} canManage={canManage} suppliers={suppliers} />}
      {tab === 'purchases' && <PurchasesTab branchId={branch._id} canManage={canManage} suppliers={suppliers} ingredients={ingredients} onReceived={() => setRev((r) => r + 1)} />}
      {tab === 'suppliers' && <SuppliersTab canManage={canManage} suppliers={suppliers} reload={sup.reload} />}
      {tab === 'recipes' && <RecipesTab canManage={canManage} ingredients={ingredients} />}
      {tab === 'activity' && <ActivityTab branchId={branch._id} />}
    </div>
  );
}
