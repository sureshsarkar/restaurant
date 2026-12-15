import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Pencil, Plus, Search, Trash2, UtensilsCrossed, Star, Flame } from 'lucide-react';
import { PERMISSIONS as P, formatMoney } from '@rms/shared';
import { categoriesApi, menuApi, settingsApi } from '@/services/api';
import { useBranch } from '@/features/branch/BranchContext';
import { useAuth } from '@/hooks/useAuth';
import { errorMessage } from '@/utils/errors';
import { rupeesToPaise, paiseToRupees } from '@/utils/money';
import ImageUpload from '@/components/ImageUpload';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { cn } from '@/lib/utils';

const VegDot = ({ veg }) => (
  <span className={cn('inline-grid h-4 w-4 place-items-center rounded-sm border-2', veg ? 'border-green-600' : 'border-red-600')} title={veg ? 'Vegetarian' : 'Non-vegetarian'}>
    <span className={cn('h-2 w-2 rounded-full', veg ? 'bg-green-600' : 'bg-red-600')} />
  </span>
);

function Switch({ checked, onChange, label, disabled }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={cn('relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-50', checked ? 'bg-green-500' : 'bg-neutral-300 dark:bg-neutral-700')}>
      <span className={cn('absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all', checked ? 'left-[22px]' : 'left-0.5')} />
    </button>
  );
}

function CategoryDialog({ open, onClose, onSaved, branchId, categories, editing }) {
  const [f, setF] = useState({ name: '', nameHi: '', parent: '', isActive: true });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) setF(editing ? { name: editing.name, nameHi: editing.nameHi || '', parent: editing.parent || '', isActive: editing.isActive } : { name: '', nameHi: '', parent: '', isActive: true }); }, [open, editing]);
  const submit = async (e) => {
    e.preventDefault(); setBusy(true);
    try {
      const body = { name: f.name, nameHi: f.nameHi, parent: f.parent || null, isActive: f.isActive };
      if (editing) await categoriesApi.update(editing._id, body); else await categoriesApi.create({ ...body, branch: branchId });
      toast.success('Category saved'); onSaved(); onClose();
    } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  };
  const parents = categories.filter((c) => !c.parent && c._id !== editing?._id);
  return (
    <Dialog open={open} onClose={onClose} title={editing ? 'Edit category' : 'New category'}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Name" htmlFor="c-name"><Input id="c-name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label="Name in Hindi (optional)" htmlFor="c-hi"><Input id="c-hi" value={f.nameHi} onChange={(e) => setF({ ...f, nameHi: e.target.value })} /></Field>
        <Field label="Parent category" htmlFor="c-parent" hint="Leave empty for a top-level category">
          <Select id="c-parent" value={f.parent} onChange={(e) => setF({ ...f, parent: e.target.value })}>
            <option value="">None (top level)</option>{parents.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
          </Select>
        </Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-orange-500" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> Visible on menu</label>
        <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Save</Button></div>
      </form>
    </Dialog>
  );
}

const emptyItem = (categoryId) => ({
  name: '', nameHi: '', category: categoryId || '', description: '', price: '', isVeg: true, isBestseller: false, isRecommended: false,
  prepTimeMin: 15, station: 'main', taxCategory: 'default', ingredients: '', allergens: '', images: [], variants: [], offerType: '', offerValue: '', isAvailable: true,
});

function ItemDialog({ open, onClose, onSaved, branchId, categories, editing, settings, defaultCategory }) {
  const [f, setF] = useState(emptyItem());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!open) return;
    if (!editing) return setF(emptyItem(defaultCategory));
    setF({
      name: editing.name, nameHi: editing.nameHi || '', category: editing.category, description: editing.description || '', price: paiseToRupees(editing.basePrice),
      isVeg: editing.isVeg, isBestseller: editing.isBestseller, isRecommended: editing.isRecommended, prepTimeMin: editing.prepTimeMin, station: editing.station,
      taxCategory: editing.taxCategory, ingredients: (editing.ingredients || []).join(', '), allergens: (editing.allergens || []).join(', '), images: editing.images || [],
      variants: (editing.variants || []).map((v) => ({ _id: v._id, kind: v.kind, name: v.name, price: paiseToRupees(v.priceDelta), isDefault: v.isDefault, isAvailable: v.isAvailable })),
      offerType: editing.offer?.type || '', offerValue: editing.offer ? (editing.offer.type === 'flat' ? paiseToRupees(editing.offer.value) : String(editing.offer.value)) : '', isAvailable: editing.isAvailable,
    });
  }, [open, editing, defaultCategory]);

  const setVariant = (i, patch) => setF((s) => ({ ...s, variants: s.variants.map((v, j) => (j === i ? { ...v, ...patch } : patch.isDefault && v.kind === s.variants[i].kind ? { ...v, isDefault: false } : v)) }));
  const list = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);

  const submit = async (e) => {
    e.preventDefault(); setBusy(true);
    try {
      const body = {
        category: f.category, name: f.name, nameHi: f.nameHi, description: f.description, basePrice: rupeesToPaise(f.price), isVeg: f.isVeg,
        isBestseller: f.isBestseller, isRecommended: f.isRecommended, prepTimeMin: Number(f.prepTimeMin) || 15, station: f.station, taxCategory: f.taxCategory,
        ingredients: list(f.ingredients), allergens: list(f.allergens), images: f.images.map(({ url, publicId }) => ({ url, publicId })),
        offer: f.offerType && f.offerValue ? { type: f.offerType, value: f.offerType === 'flat' ? rupeesToPaise(f.offerValue) : Math.round(Number(f.offerValue)) } : null,
        variants: f.variants.map((v, i) => ({ ...(v._id && { _id: v._id }), kind: v.kind, name: v.name, priceDelta: rupeesToPaise(v.price || 0), isDefault: v.kind === 'size' && v.isDefault, isAvailable: v.isAvailable, sortOrder: i })),
      };
      if (editing) await menuApi.update(editing._id, body); else await menuApi.create({ ...body, branch: branchId });
      toast.success(editing ? 'Item updated' : 'Item added'); onSaved(); onClose();
    } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  };

  return (
    <Dialog open={open} onClose={onClose} wide title={editing ? 'Edit menu item' : 'New menu item'}>
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="i-name"><Input id="i-name" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label="Name in Hindi" htmlFor="i-hi" hint="Used for Hindi voice announcements"><Input id="i-hi" value={f.nameHi} onChange={(e) => setF({ ...f, nameHi: e.target.value })} /></Field>
          <Field label="Category" htmlFor="i-cat">
            <Select id="i-cat" required value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
              <option value="">Select...</option>{categories.map((c) => <option key={c._id} value={c._id}>{c.parent ? '— ' : ''}{c.name}</option>)}
            </Select>
          </Field>
          <Field label="Base price (₹)" htmlFor="i-price"><Input id="i-price" required type="number" min="0" step="0.01" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
          <Field label="Kitchen station" htmlFor="i-st"><Select id="i-st" value={f.station} onChange={(e) => setF({ ...f, station: e.target.value })}>{settings.stations.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}</Select></Field>
          <Field label="Tax rule" htmlFor="i-tax"><Select id="i-tax" value={f.taxCategory} onChange={(e) => setF({ ...f, taxCategory: e.target.value })}>{settings.taxRules.map((t) => <option key={t.key} value={t.key}>{t.name}</option>)}</Select></Field>
          <Field label="Preparation time (min)" htmlFor="i-prep"><Input id="i-prep" type="number" min="1" max="240" value={f.prepTimeMin} onChange={(e) => setF({ ...f, prepTimeMin: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-2">
            <Field label="Offer" htmlFor="i-off"><Select id="i-off" value={f.offerType} onChange={(e) => setF({ ...f, offerType: e.target.value })}><option value="">None</option><option value="percent">% off</option><option value="flat">₹ off</option></Select></Field>
            <Field label="Value" htmlFor="i-offv"><Input id="i-offv" type="number" min="0" disabled={!f.offerType} value={f.offerValue} onChange={(e) => setF({ ...f, offerValue: e.target.value })} /></Field>
          </div>
        </div>
        <Field label="Description" htmlFor="i-desc"><textarea id="i-desc" rows={2} maxLength={1000} className="w-full rounded-lg border border-neutral-300 bg-white p-3 text-sm dark:border-neutral-700 dark:bg-charcoal-900" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Ingredients" htmlFor="i-ing" hint="Comma separated"><Input id="i-ing" value={f.ingredients} onChange={(e) => setF({ ...f, ingredients: e.target.value })} /></Field>
          <Field label="Allergens" htmlFor="i-all" hint="e.g. gluten, dairy, nuts"><Input id="i-all" value={f.allergens} onChange={(e) => setF({ ...f, allergens: e.target.value })} /></Field>
        </div>
        <Field label="Photos (up to 5)"><ImageUpload value={f.images} onChange={(images) => setF({ ...f, images })} folder="menu" max={5} /></Field>
        <div className="flex flex-wrap gap-5 text-sm">
          {[['isVeg', 'Vegetarian'], ['isBestseller', 'Bestseller'], ['isRecommended', 'Recommended']].map(([k, l]) => (
            <label key={k} className="flex items-center gap-2"><input type="checkbox" className="accent-orange-500" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} /> {l}</label>
          ))}
        </div>

        <div className="rounded-xl border p-3 dark:border-neutral-800">
          <div className="mb-2 flex items-center justify-between">
            <p className="text-sm font-medium">Sizes & add-ons</p>
            <div className="flex gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => setF({ ...f, variants: [...f.variants, { kind: 'size', name: '', price: '0', isDefault: !f.variants.some((v) => v.kind === 'size'), isAvailable: true }] })}>+ Size</Button>
              <Button type="button" variant="outline" size="sm" onClick={() => setF({ ...f, variants: [...f.variants, { kind: 'addon', name: '', price: '0', isDefault: false, isAvailable: true }] })}>+ Add-on</Button>
            </div>
          </div>
          {f.variants.length === 0 && <p className="text-xs text-neutral-500">No sizes or add-ons. Price = base price. Price here is the extra amount added to the base price.</p>}
          {f.variants.map((v, i) => (
            <div key={v._id || i} className="mb-2 grid grid-cols-[70px_1fr_90px_auto_auto] items-center gap-2">
              <Badge tone={v.kind === 'size' ? 'brand' : 'neutral'}>{v.kind === 'size' ? 'Size' : 'Add-on'}</Badge>
              <Input aria-label="Variant name" required placeholder={v.kind === 'size' ? 'e.g. Large' : 'e.g. Extra Cheese'} value={v.name} onChange={(e) => setVariant(i, { name: e.target.value })} />
              <Input aria-label="Extra price in rupees" type="number" step="0.01" placeholder="+₹" value={v.price} onChange={(e) => setVariant(i, { price: e.target.value })} />
              {v.kind === 'size' ? <label className="flex items-center gap-1 text-xs"><input type="radio" name="defsize" className="accent-orange-500" checked={v.isDefault} onChange={() => setVariant(i, { isDefault: true })} /> Default</label> : <span />}
              <Button type="button" variant="ghost" size="icon" aria-label="Remove variant" onClick={() => setF({ ...f, variants: f.variants.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4 text-red-500" /></Button>
            </div>
          ))}
        </div>
        <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>{editing ? 'Save changes' : 'Add item'}</Button></div>
      </form>
    </Dialog>
  );
}

export default function Menu() {
  const { branch } = useBranch();
  const { can } = useAuth();
  const canManage = can(P.MENU_MANAGE);
  const canToggle = can(P.MENU_AVAILABILITY);
  const [cats, setCats] = useState(null);
  const [items, setItems] = useState(null);
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState(null);
  const [sel, setSel] = useState('all');
  const [search, setSearch] = useState('');
  const [veg, setVeg] = useState('');
  const [catDlg, setCatDlg] = useState({ open: false, editing: null });
  const [itemDlg, setItemDlg] = useState({ open: false, editing: null });

  const load = useCallback(async () => {
    if (!branch) return;
    setError(null);
    try {
      const [c, i, s] = await Promise.all([categoriesApi.list(branch._id), menuApi.list({ branch: branch._id }), settingsApi.get()]);
      setCats(c); setItems(i.data); setSettings(s);
    } catch (e) { setError(errorMessage(e)); }
  }, [branch]);
  useEffect(() => { load(); }, [load]);

  const catName = useMemo(() => Object.fromEntries((cats || []).map((c) => [c._id, c.name])), [cats]);
  const shown = useMemo(() => (items || []).filter((i) => {
    if (sel !== 'all') { const c = cats.find((x) => x._id === i.category); if (i.category !== sel && c?.parent !== sel) return false; }
    if (veg && String(i.isVeg) !== veg) return false;
    return !search || i.name.toLowerCase().includes(search.toLowerCase());
  }), [items, cats, sel, veg, search]);

  const toggle = async (item, value) => {
    setItems((list) => list.map((x) => (x._id === item._id ? { ...x, isAvailable: value } : x))); // optimistic
    try { await menuApi.setAvailability(item._id, value); toast.success(`${item.name} marked ${value ? 'available' : 'out of stock'}`); }
    catch (e) { toast.error(errorMessage(e)); load(); }
  };
  const archive = async (item) => {
    if (!window.confirm(`Remove "${item.name}" from the menu? Past orders keep their history.`)) return;
    try { await menuApi.archive(item._id); toast.success('Item removed'); load(); } catch (e) { toast.error(errorMessage(e)); }
  };
  const removeCat = async (c) => {
    if (!window.confirm(`Delete category "${c.name}"?`)) return;
    try { await categoriesApi.remove(c._id); toast.success('Category deleted'); if (sel === c._id) setSel('all'); load(); } catch (e) { toast.error(errorMessage(e)); }
  };

  if (!branch) return <Skeleton className="h-64" />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-bold">Menu</h1><p className="text-sm text-neutral-500">{branch.name} · {items?.length ?? '…'} items</p></div>
        {canManage && <Button onClick={() => setItemDlg({ open: true, editing: null })} disabled={!cats?.length}><Plus className="h-4 w-4" /> Add item</Button>}
      </div>

      <div className="grid gap-5 lg:grid-cols-[220px_1fr]">
        <Card className="h-fit p-2">
          <div className="flex items-center justify-between px-2 py-1.5"><span className="text-xs font-semibold uppercase text-neutral-500">Categories</span>
            {canManage && <button aria-label="Add category" className="rounded p-1 hover:bg-neutral-100 dark:hover:bg-neutral-800" onClick={() => setCatDlg({ open: true, editing: null })}><Plus className="h-4 w-4" /></button>}</div>
          {!cats ? <div className="space-y-2 p-2"><Skeleton className="h-8" /><Skeleton className="h-8" /></div> : (
            <ul>
              <li><button className={cn('w-full rounded-lg px-3 py-2 text-left text-sm', sel === 'all' ? 'bg-brand-500/10 font-medium text-brand-600' : 'hover:bg-neutral-100 dark:hover:bg-neutral-800')} onClick={() => setSel('all')}>All items</button></li>
              {cats.map((c) => (
                <li key={c._id} className="group flex items-center">
                  <button className={cn('flex-1 truncate rounded-lg px-3 py-2 text-left text-sm', c.parent && 'pl-7', sel === c._id ? 'bg-brand-500/10 font-medium text-brand-600' : 'hover:bg-neutral-100 dark:hover:bg-neutral-800', !c.isActive && 'opacity-50')} onClick={() => setSel(c._id)}>{c.name}</button>
                  {canManage && <span className="hidden gap-0.5 pr-1 group-hover:flex">
                    <button aria-label={`Edit ${c.name}`} className="rounded p-1 hover:bg-neutral-100 dark:hover:bg-neutral-800" onClick={() => setCatDlg({ open: true, editing: c })}><Pencil className="h-3.5 w-3.5" /></button>
                    <button aria-label={`Delete ${c.name}`} className="rounded p-1 hover:bg-neutral-100 dark:hover:bg-neutral-800" onClick={() => removeCat(c)}><Trash2 className="h-3.5 w-3.5 text-red-500" /></button></span>}
                </li>
              ))}
            </ul>
          )}
          {cats?.length === 0 && <p className="p-3 text-xs text-neutral-500">Create your first category to start building the menu.</p>}
        </Card>

        <div className="space-y-4">
          <div className="flex flex-wrap gap-3">
            <div className="relative min-w-52 flex-1"><Search className="absolute left-3 top-3 h-4 w-4 text-neutral-400" aria-hidden /><Input className="pl-9" aria-label="Search menu" placeholder="Search dishes" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
            <Select className="w-40" aria-label="Veg filter" value={veg} onChange={(e) => setVeg(e.target.value)}><option value="">Veg & Non-veg</option><option value="true">Veg only</option><option value="false">Non-veg only</option></Select>
          </div>
          {!items ? <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-64" />)}</div>
          : shown.length === 0 ? <Card><EmptyState icon={UtensilsCrossed} title="No dishes here yet" description={canManage ? 'Add a dish or change your filters.' : 'Nothing matches your filters.'} /></Card> : (
            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {shown.map((it) => (
                <Card key={it._id} className={cn('overflow-hidden transition-shadow hover:shadow-md', !it.isActive && 'opacity-50')}>
                  <div className="relative h-36 bg-neutral-100 dark:bg-neutral-800">
                    {it.images?.[0] ? <img src={it.images[0].url} alt={it.name} loading="lazy" className={cn('h-full w-full object-cover', !it.isAvailable && 'grayscale')} /> : <div className="grid h-full place-items-center text-neutral-400"><UtensilsCrossed className="h-8 w-8" /></div>}
                    <div className="absolute left-2 top-2 flex gap-1">
                      {it.isBestseller && <Badge tone="brand"><Flame className="mr-1 h-3 w-3" />Bestseller</Badge>}
                      {it.isRecommended && <Badge tone="green"><Star className="mr-1 h-3 w-3" />Pick</Badge>}
                    </div>
                    {!it.isAvailable && <span className="absolute inset-x-0 bottom-0 bg-black/70 py-1 text-center text-xs font-medium text-white">Out of stock</span>}
                  </div>
                  <div className="space-y-2 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0"><p className="flex items-center gap-2 font-semibold"><VegDot veg={it.isVeg} /><span className="truncate">{it.name}</span></p>
                        <p className="text-xs text-neutral-500">{catName[it.category]} · {it.prepTimeMin} min · {it.station}</p></div>
                      <p className="whitespace-nowrap font-semibold text-brand-600">{formatMoney(it.basePrice)}</p>
                    </div>
                    {it.variants?.length > 0 && <p className="truncate text-xs text-neutral-500">{it.variants.filter((v) => v.kind === 'size').length} sizes · {it.variants.filter((v) => v.kind === 'addon').length} add-ons</p>}
                    <div className="flex items-center justify-between pt-1">
                      <label className="flex items-center gap-2 text-xs"><Switch checked={it.isAvailable} disabled={!canToggle || !it.isActive} label={`${it.name} available`} onChange={(v) => toggle(it, v)} />{it.isAvailable ? 'Available' : 'Out of stock'}</label>
                      {canManage && <div className="flex gap-1">
                        <Button variant="ghost" size="icon" aria-label={`Edit ${it.name}`} onClick={() => setItemDlg({ open: true, editing: it })}><Pencil className="h-4 w-4" /></Button>
                        {it.isActive && <Button variant="ghost" size="icon" aria-label={`Remove ${it.name}`} onClick={() => archive(it)}><Trash2 className="h-4 w-4 text-red-500" /></Button>}
                      </div>}
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </div>
      </div>
      <CategoryDialog open={catDlg.open} editing={catDlg.editing} onClose={() => setCatDlg({ open: false, editing: null })} onSaved={load} branchId={branch._id} categories={cats || []} />
      {settings && <ItemDialog open={itemDlg.open} editing={itemDlg.editing} onClose={() => setItemDlg({ open: false, editing: null })} onSaved={load} branchId={branch._id} categories={cats || []} settings={settings} defaultCategory={sel !== 'all' ? sel : ''} />}
    </div>
  );
}
