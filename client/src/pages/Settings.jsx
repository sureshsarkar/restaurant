import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Plus, Save, Trash2 } from 'lucide-react';
import { branchesApi, restaurantApi, settingsApi } from '@/services/api';
import { useBranch } from '@/features/branch/BranchContext';
import { errorMessage } from '@/utils/errors';
import ImageUpload from '@/components/ImageUpload';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle, ErrorState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';
import GuestSettings from './GuestSettings';

const clean = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== '' && v !== undefined));

function ProfileTab() {
  const [r, setR] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const load = useCallback(() => restaurantApi.me().then(setR).catch((e) => setError(errorMessage(e))), []);
  useEffect(() => { load(); }, [load]);
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!r) return <Skeleton className="h-96" />;
  const set = (k, v) => setR({ ...r, [k]: v });
  const setAddr = (k, v) => setR({ ...r, address: { ...r.address, [k]: v } });
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const a = r.address || {};
      const updated = await restaurantApi.update({
        name: r.name, phone: r.phone || '', email: r.email || '', gstin: r.gstin || '', fssai: r.fssai || '',
        address: clean({ line1: a.line1, line2: a.line2, city: a.city, state: a.state, pincode: a.pincode }),
        logo: r.logo?.url ? { url: r.logo.url, publicId: r.logo.publicId } : null,
      });
      setR(updated);
      toast.success('Restaurant profile saved');
    } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <form onSubmit={save} className="space-y-5">
      <Card><CardHeader><CardTitle>Branding</CardTitle></CardHeader><CardContent className="space-y-4">
        <Field label="Logo" hint="Shown on QR cards and invoices. PNG or JPEG works best for printing."><ImageUpload value={r.logo?.url ? [r.logo] : []} onChange={(v) => set('logo', v[0] || null)} folder="logo" label="Logo" /></Field>
        <Field label="Restaurant name" htmlFor="r-name"><Input id="r-name" required value={r.name} onChange={(e) => set('name', e.target.value)} /></Field>
      </CardContent></Card>
      <Card><CardHeader><CardTitle>Contact & compliance</CardTitle></CardHeader><CardContent className="grid gap-4 sm:grid-cols-2">
        <Field label="Phone" htmlFor="r-ph"><Input id="r-ph" value={r.phone || ''} onChange={(e) => set('phone', e.target.value)} /></Field>
        <Field label="Email" htmlFor="r-em"><Input id="r-em" type="email" value={r.email || ''} onChange={(e) => set('email', e.target.value)} /></Field>
        <Field label="GSTIN" htmlFor="r-gst" hint="Leave blank if not GST registered"><Input id="r-gst" maxLength={15} value={r.gstin || ''} onChange={(e) => set('gstin', e.target.value.toUpperCase())} /></Field>
        <Field label="FSSAI licence number" htmlFor="r-fs" hint="14 digits"><Input id="r-fs" maxLength={14} value={r.fssai || ''} onChange={(e) => set('fssai', e.target.value)} /></Field>
      </CardContent></Card>
      <Card><CardHeader><CardTitle>Address</CardTitle></CardHeader><CardContent className="grid gap-4 sm:grid-cols-2">
        <Field label="Address line 1" htmlFor="a1"><Input id="a1" value={r.address?.line1 || ''} onChange={(e) => setAddr('line1', e.target.value)} /></Field>
        <Field label="Address line 2" htmlFor="a2"><Input id="a2" value={r.address?.line2 || ''} onChange={(e) => setAddr('line2', e.target.value)} /></Field>
        <Field label="City" htmlFor="a3"><Input id="a3" value={r.address?.city || ''} onChange={(e) => setAddr('city', e.target.value)} /></Field>
        <Field label="State" htmlFor="a4"><Input id="a4" value={r.address?.state || ''} onChange={(e) => setAddr('state', e.target.value)} /></Field>
        <Field label="Pincode" htmlFor="a5"><Input id="a5" maxLength={6} value={r.address?.pincode || ''} onChange={(e) => setAddr('pincode', e.target.value)} /></Field>
      </CardContent></Card>
      <Button type="submit" loading={busy}><Save className="h-4 w-4" /> Save profile</Button>
    </form>
  );
}

function BranchesTab() {
  const { branches, reload, loading } = useBranch();
  const [dlg, setDlg] = useState(null);
  const [f, setF] = useState({ name: '', code: '' });
  const [busy, setBusy] = useState(false);
  const open = (b) => { setDlg(b || {}); setF(b ? { name: b.name, code: b.code } : { name: '', code: '' }); };
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      if (dlg._id) await branchesApi.update(dlg._id, { name: f.name }); else await branchesApi.create(f);
      toast.success('Branch saved');
      setDlg(null);
      reload();
    } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  };
  const toggle = async (b) => { try { await branchesApi.update(b._id, { isActive: !b.isActive }); reload(); } catch (err) { toast.error(errorMessage(err)); } };
  return (
    <div className="space-y-4">
      <div className="flex justify-end"><Button onClick={() => open()}><Plus className="h-4 w-4" /> Add branch</Button></div>
      {loading ? <Skeleton className="h-32" /> : (
        <Card className="divide-y dark:divide-neutral-800">
          {branches.map((b) => (
            <div key={b._id} className="flex items-center justify-between gap-3 p-4">
              <p className="font-medium">{b.name} <Badge className="ml-2">{b.code}</Badge> {!b.isActive && <Badge tone="red">Inactive</Badge>}</p>
              <div className="flex gap-2"><Button variant="outline" size="sm" onClick={() => open(b)}>Rename</Button><Button variant="outline" size="sm" onClick={() => toggle(b)}>{b.isActive ? 'Deactivate' : 'Activate'}</Button></div>
            </div>
          ))}
        </Card>
      )}
      <Dialog open={Boolean(dlg)} onClose={() => setDlg(null)} title={dlg?._id ? 'Rename branch' : 'New branch'}>
        <form onSubmit={submit} className="space-y-4">
          <Field label="Branch name" htmlFor="br-n"><Input id="br-n" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          {!dlg?._id && <Field label="Code" htmlFor="br-c" hint="2-10 letters or digits, e.g. AIRPORT"><Input id="br-c" required maxLength={10} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></Field>}
          <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={() => setDlg(null)}>Cancel</Button><Button type="submit" loading={busy}>Save</Button></div>
        </form>
      </Dialog>
    </div>
  );
}

function TaxTab({ settings, onSaved }) {
  const [rules, setRules] = useState(() => settings.taxRules.map((r) => ({ key: r.key, name: r.name, components: r.components.map((c) => ({ name: c.name, pct: String(c.rateBp / 100) })) })));
  const [stations, setStations] = useState(() => settings.stations.map((s) => ({ key: s.key, name: s.name })));
  const [pos, setPos] = useState({ requireRegister: !!settings.pos?.requireRegister, maxDiscountPercent: String(settings.pos?.maxDiscountPercent ?? 20) });
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    try {
      const updated = await settingsApi.update({
        pos: { requireRegister: pos.requireRegister, maxDiscountPercent: Math.min(100, Math.max(0, parseFloat(pos.maxDiscountPercent) || 0)) },
        taxRules: rules.map((r) => ({ key: r.key, name: r.name, components: r.components.map((c) => ({ name: c.name, rateBp: Math.round(parseFloat(c.pct || 0) * 100) })) })),
        stations,
      });
      toast.success('Settings saved');
      onSaved(updated);
    } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  };
  const upRule = (i, p) => setRules(rules.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const upComp = (i, k, p) => upRule(i, { components: rules[i].components.map((x, y) => (y === k ? { ...x, ...p } : x)) });
  const slug = (v) => v.toLowerCase().replace(/[^a-z0-9_-]/g, '');
  return (
    <div className="space-y-5">
      <Card><CardHeader><CardTitle>Tax rules (GST)</CardTitle><p className="text-sm text-neutral-500">Define as many rules as you need and assign one to each menu item. Rates are never hardcoded. GST usually splits equally into CGST + SGST.</p></CardHeader>
        <CardContent className="space-y-4">
          {rules.map((r, i) => (
            <div key={i} className="space-y-2 rounded-xl border p-3 dark:border-neutral-800">
              <div className="grid gap-2 sm:grid-cols-[140px_1fr_auto]">
                <Input aria-label="Rule key" placeholder="key e.g. default" value={r.key} onChange={(e) => upRule(i, { key: slug(e.target.value) })} />
                <Input aria-label="Rule name" placeholder="Display name e.g. GST 5%" value={r.name} onChange={(e) => upRule(i, { name: e.target.value })} />
                <Button variant="ghost" size="icon" aria-label="Remove rule" onClick={() => setRules(rules.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4 text-red-500" /></Button>
              </div>
              {r.components.map((c, k) => (
                <div key={k} className="grid grid-cols-[1fr_110px_auto] gap-2">
                  <Input aria-label="Tax component" placeholder="CGST" value={c.name} onChange={(e) => upComp(i, k, { name: e.target.value })} />
                  <Input aria-label="Rate percent" type="number" step="0.01" min="0" max="100" placeholder="%" value={c.pct} onChange={(e) => upComp(i, k, { pct: e.target.value })} />
                  <Button variant="ghost" size="icon" aria-label="Remove component" onClick={() => upRule(i, { components: r.components.filter((_, y) => y !== k) })}><Trash2 className="h-4 w-4" /></Button>
                </div>
              ))}
              <Button variant="outline" size="sm" onClick={() => upRule(i, { components: [...r.components, { name: '', pct: '' }] })}>+ Component</Button>
            </div>
          ))}
          <Button variant="outline" onClick={() => setRules([...rules, { key: '', name: '', components: [{ name: 'CGST', pct: '' }, { name: 'SGST', pct: '' }] }])}><Plus className="h-4 w-4" /> Add tax rule</Button>
        </CardContent></Card>
      <Card><CardHeader><CardTitle>Kitchen stations</CardTitle><p className="text-sm text-neutral-500">Menu items are routed to the station you pick for them.</p></CardHeader>
        <CardContent className="space-y-2">
          {stations.map((s, i) => (
            <div key={i} className="grid grid-cols-[140px_1fr_auto] gap-2">
              <Input aria-label="Station key" placeholder="key" value={s.key} onChange={(e) => setStations(stations.map((x, j) => (j === i ? { ...x, key: slug(e.target.value) } : x)))} />
              <Input aria-label="Station name" placeholder="Name" value={s.name} onChange={(e) => setStations(stations.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
              <Button variant="ghost" size="icon" aria-label="Remove station" disabled={stations.length === 1} onClick={() => setStations(stations.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4 text-red-500" /></Button>
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={() => setStations([...stations, { key: '', name: '' }])}><Plus className="h-4 w-4" /> Add station</Button>
        </CardContent></Card>
      <Card><CardHeader><CardTitle>Point of sale</CardTitle><p className="text-sm text-neutral-500">Cash handling and discount limits for cashiers, waiters and managers.</p></CardHeader>
        <CardContent className="space-y-3">
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={pos.requireRegister} onChange={(e) => setPos({ ...pos, requireRegister: e.target.checked })} /><span><b>Require an open till for cash</b><br /><span className="text-neutral-500">Cash payments and cash refunds are refused until the cashier has opened their till, so every rupee is counted in a shift.</span></span></label>
          <Field label="Largest discount staff can give (%)" htmlFor="pos-maxdisc" hint="Applies to manual percentage discounts at the POS and on waiter orders."><Input id="pos-maxdisc" type="number" min="0" max="100" step="1" className="max-w-[140px]" value={pos.maxDiscountPercent} onChange={(e) => setPos({ ...pos, maxDiscountPercent: e.target.value })} /></Field>
        </CardContent></Card>
      <Button onClick={save} loading={busy}><Save className="h-4 w-4" /> Save tax rules, stations & POS</Button>
    </div>
  );
}

const TABS = [['profile', 'Restaurant'], ['branches', 'Branches'], ['tax', 'Taxes & stations'], ['guests', 'Loyalty & reservations']];

export default function Settings() {
  const [tab, setTab] = useState('profile');
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => settingsApi.get().then(setSettings).catch((e) => setError(errorMessage(e))), []);
  useEffect(() => { load(); }, [load]);
  return (
    <div className="space-y-5">
      <div><h1 className="text-2xl font-bold">Settings</h1><p className="text-sm text-neutral-500">Currency ₹ INR · Timezone Asia/Kolkata</p></div>
      <div role="tablist" className="flex gap-1 border-b dark:border-neutral-800">
        {TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('-mb-px border-b-2 px-4 py-2 text-sm font-medium', tab === k ? 'border-brand-500 text-brand-600' : 'border-transparent text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200')}>{l}</button>)}
      </div>
      {tab === 'profile' && <ProfileTab />}
      {tab === 'branches' && <BranchesTab />}
      {tab === 'guests' && (error ? <ErrorState message={error} onRetry={load} /> : !settings ? <Skeleton className="h-64" /> : <GuestSettings settings={settings} onSaved={setSettings} />)}
      {tab === 'tax' && (error ? <ErrorState message={error} onRetry={load} /> : !settings ? <Skeleton className="h-64" /> : <TaxTab settings={settings} onSaved={setSettings} />)}
    </div>
  );
}
