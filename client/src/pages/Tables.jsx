import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Download, Plus, Printer, QrCode, RefreshCw, ShieldOff, Users, LayoutGrid } from 'lucide-react';
import { PERMISSIONS as P } from '@rms/shared';
import { downloadBlob, fetchBlob, openBlob, tablesApi } from '@/services/api';
import { useBranch } from '@/features/branch/BranchContext';
import { useAuth } from '@/hooks/useAuth';
import { errorMessage } from '@/utils/errors';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { cn } from '@/lib/utils';

const STATUS = {
  available: ['Available', 'border-green-500 bg-green-50 dark:bg-green-900/20'],
  occupied: ['Occupied', 'border-red-500 bg-red-50 dark:bg-red-900/20'],
  reserved: ['Reserved', 'border-yellow-500 bg-yellow-50 dark:bg-yellow-900/20'],
  preparing: ['Food preparing', 'border-blue-500 bg-blue-50 dark:bg-blue-900/20'],
  bill_requested: ['Bill requested', 'border-purple-500 bg-purple-50 dark:bg-purple-900/20'],
  unavailable: ['Unavailable', 'border-neutral-400 bg-neutral-100 dark:bg-neutral-800'],
};
const DOT = { available: 'bg-green-500', occupied: 'bg-red-500', reserved: 'bg-yellow-500', preparing: 'bg-blue-500', bill_requested: 'bg-purple-500', unavailable: 'bg-neutral-400' };
const MANUAL = ['available', 'reserved', 'unavailable'];

const duration = (from) => {
  const m = Math.max(0, Math.floor((Date.now() - new Date(from)) / 60000));
  return m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${m % 60}m`;
};

function TableDialog({ table, onClose, onChanged, branchId }) {
  const [f, setF] = useState(null);
  const [qrUrl, setQrUrl] = useState(null);
  const [busy, setBusy] = useState(false);
  const tableId = table?._id;

  const loadQr = useCallback(() => {
    if (!tableId) return;
    setQrUrl(null);
    fetchBlob(`/api/tables/${tableId}/qr.png`, { size: 320, t: Date.now() })
      .then((b) => setQrUrl(URL.createObjectURL(b)))
      .catch(() => setQrUrl('error'));
  }, [tableId]);

  useEffect(() => {
    if (!table) return;
    setF({ number: table.number ?? '', label: table.label || '', capacity: table.capacity ?? 4, area: table.area || '', status: table.status || 'available', isActive: table.isActive ?? true });
    loadQr();
  }, [tableId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (qrUrl && qrUrl !== 'error') URL.revokeObjectURL(qrUrl); }, [qrUrl]);

  if (!table || !f) return null;
  const isNew = !tableId;
  const manualStatus = MANUAL.includes(table.status) || isNew;

  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const body = { number: Number(f.number), label: f.label, capacity: Number(f.capacity), area: f.area };
      if (isNew) await tablesApi.create({ ...body, branch: branchId });
      else await tablesApi.update(tableId, { ...body, ...(manualStatus && { status: f.status }), isActive: f.isActive });
      toast.success('Table saved');
      onChanged();
      if (isNew) onClose();
    } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  };
  const run = (fn, ok) => async () => {
    try { await fn(); toast.success(ok); onChanged(); loadQr(); } catch (err) { toast.error(errorMessage(err)); }
  };
  const regen = () => window.confirm('Generate a new QR code? Any printed code for this table will stop working.') && run(() => tablesApi.regenerate(tableId), 'New QR code generated')();
  const revoke = () => window.confirm('Revoke this QR code? Customers cannot order from this table until you regenerate it.') && run(() => tablesApi.revoke(tableId), 'QR code revoked')();
  const dl = (path, name) => downloadBlob(path, name).catch((e) => toast.error(errorMessage(e)));

  return (
    <Dialog open onClose={onClose} wide title={isNew ? 'Add table' : `Table ${String(table.number).padStart(2, '0')}`}>
      <div className={cn('grid gap-6', !isNew && 'sm:grid-cols-2')}>
        <form onSubmit={save} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <Field label="Table number" htmlFor="t-n"><Input id="t-n" type="number" min="1" required value={f.number} onChange={(e) => setF({ ...f, number: e.target.value })} /></Field>
            <Field label="Seats" htmlFor="t-c"><Input id="t-c" type="number" min="1" max="50" required value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></Field>
          </div>
          <Field label="Area / section" htmlFor="t-a"><Input id="t-a" placeholder="e.g. Terrace" value={f.area} onChange={(e) => setF({ ...f, area: e.target.value })} /></Field>
          <Field label="Label (optional)" htmlFor="t-l"><Input id="t-l" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></Field>
          {!isNew && (
            <>
              <Field label="Status" htmlFor="t-s" hint={manualStatus ? undefined : 'Controlled by the active dining session'}>
                <Select id="t-s" disabled={!manualStatus} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
                  {Object.entries(STATUS).map(([k, [l]]) => <option key={k} value={k} disabled={!MANUAL.includes(k)}>{l}</option>)}
                </Select>
              </Field>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="accent-orange-500" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> Table is in use (uncheck to deactivate)</label>
            </>
          )}
          <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onClose}>Close</Button><Button type="submit" loading={busy}>Save</Button></div>
        </form>

        {!isNew && (
          <div className="space-y-3">
            <div className="grid aspect-square w-full max-w-[260px] place-items-center rounded-xl border bg-white p-2 dark:border-neutral-700">
              {qrUrl === null ? <Skeleton className="h-full w-full" /> : qrUrl === 'error' ? <p className="text-xs text-red-600">Could not load QR</p> : <img src={qrUrl} alt={`QR code for table ${table.number}`} className={cn('h-full w-full', table.qrRevoked && 'opacity-30')} />}
            </div>
            {table.qrRevoked && <Badge tone="red">QR revoked - customers cannot order</Badge>}
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={() => dl(`/api/tables/${tableId}/qr.png`, `table-${table.number}-qr.png`)}><Download className="h-4 w-4" /> PNG</Button>
              <Button variant="outline" size="sm" onClick={() => dl(`/api/tables/${tableId}/qr-card.pdf`, `table-${table.number}-qr-card.pdf`)}><Download className="h-4 w-4" /> PDF card</Button>
              <Button variant="outline" size="sm" onClick={() => openBlob(`/api/tables/${tableId}/qr-card.pdf`).catch((e) => toast.error(errorMessage(e)))}><Printer className="h-4 w-4" /> Print</Button>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" onClick={regen}><RefreshCw className="h-4 w-4" /> Regenerate</Button>
              {!table.qrRevoked && <Button variant="outline" size="sm" onClick={revoke}><ShieldOff className="h-4 w-4 text-red-500" /> Revoke</Button>}
            </div>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function BulkDialog({ open, onClose, onDone, branchId }) {
  const [f, setF] = useState({ from: 1, to: 10, capacity: 4 });
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await tablesApi.bulk({ branch: branchId, from: Number(f.from), to: Number(f.to), capacity: Number(f.capacity) });
      toast.success(`Created ${r.created} tables${r.skipped ? ` (${r.skipped} already existed)` : ''}`);
      onDone();
      onClose();
    } catch (err) { toast.error(errorMessage(err)); } finally { setBusy(false); }
  };
  return (
    <Dialog open={open} onClose={onClose} title="Add several tables">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <Field label="From" htmlFor="b-f"><Input id="b-f" type="number" min="1" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
          <Field label="To" htmlFor="b-t"><Input id="b-t" type="number" min="1" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
          <Field label="Seats each" htmlFor="b-c"><Input id="b-c" type="number" min="1" value={f.capacity} onChange={(e) => setF({ ...f, capacity: e.target.value })} /></Field>
        </div>
        <p className="text-xs text-neutral-500">Existing table numbers in this range are skipped. Each table gets its own unique QR code.</p>
        <div className="flex justify-end gap-2"><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Create</Button></div>
      </form>
    </Dialog>
  );
}

export default function Tables() {
  const { branch } = useBranch();
  const { can } = useAuth();
  const canManage = can(P.TABLES_MANAGE);
  const [tables, setTables] = useState(null);
  const [error, setError] = useState(null);
  const [dlg, setDlg] = useState(null);
  const [bulk, setBulk] = useState(false);
  const [picked, setPicked] = useState(new Set());
  const [, tick] = useState(0);

  const load = useCallback(async () => {
    if (!branch) return;
    setError(null);
    try { setTables(await tablesApi.list(branch._id)); } catch (e) { setError(errorMessage(e)); }
  }, [branch]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30000); return () => clearInterval(t); }, []);

  const current = useMemo(() => (dlg?._id && tables ? tables.find((t) => t._id === dlg._id) || dlg : dlg), [dlg, tables]);
  const togglePick = (id) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const print = (ids) => openBlob('/api/tables/qr-cards.pdf', { branch: branch._id, ...(ids?.length && { ids: ids.join(',') }) }).catch((e) => toast.error(errorMessage(e)));
  const counts = useMemo(() => (tables || []).filter((t) => t.isActive).reduce((a, t) => ({ ...a, [t.status]: (a[t.status] || 0) + 1 }), {}), [tables]);

  if (!branch) return <Skeleton className="h-64" />;
  if (error) return <ErrorState message={error} onRetry={load} />;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-2xl font-bold">Tables & QR codes</h1><p className="text-sm text-neutral-500">{branch.name} · floor view</p></div>
        {canManage && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => print(picked.size ? [...picked] : null)} disabled={!tables?.length}><Printer className="h-4 w-4" /> {picked.size ? `Print ${picked.size} QR cards` : 'Print all QR cards'}</Button>
            <Button variant="outline" onClick={() => setBulk(true)}><Plus className="h-4 w-4" /> Add several</Button>
            <Button onClick={() => setDlg({})}><Plus className="h-4 w-4" /> Add table</Button>
          </div>
        )}
      </div>

      <div className="flex flex-wrap gap-4 text-xs">
        {Object.entries(STATUS).map(([k, [l]]) => <span key={k} className="flex items-center gap-1.5"><span className={cn('h-2.5 w-2.5 rounded-full', DOT[k])} />{l}{counts[k] ? ` (${counts[k]})` : ''}</span>)}
      </div>

      {!tables ? (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">{Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="h-32" />)}</div>
      ) : tables.length === 0 ? (
        <Card><EmptyState icon={LayoutGrid} title="No tables yet" description="Add your tables to generate a unique QR code for each one." action={canManage && <Button onClick={() => setBulk(true)}>Add tables</Button>} /></Card>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
          {tables.map((t) => {
            const [label, cls] = STATUS[t.status] || STATUS.available;
            return (
              <div key={t._id} className={cn('relative rounded-xl border-2 p-4 transition-shadow hover:shadow-md', cls, !t.isActive && 'opacity-40')}>
                {canManage && <input type="checkbox" aria-label={`Select table ${t.number} for printing`} className="absolute right-2 top-2 accent-orange-500" checked={picked.has(t._id)} onChange={() => togglePick(t._id)} />}
                <button className="block w-full text-left" onClick={() => setDlg(t)} aria-label={`Open table ${t.number}`}>
                  <p className="text-3xl font-bold">{String(t.number).padStart(2, '0')}</p>
                  <p className="mt-1 text-xs font-medium">{t.isActive ? label : 'Inactive'}</p>
                  <p className="mt-2 flex items-center gap-1 text-xs text-neutral-600 dark:text-neutral-400"><Users className="h-3 w-3" /> {t.capacity}{t.area ? ` · ${t.area}` : ''}</p>
                  {t.activeSession && <p className="mt-1 text-xs font-medium">Seated {duration(t.activeSession.startedAt)}</p>}
                  {t.qrRevoked && <Badge tone="red" className="mt-2"><QrCode className="mr-1 h-3 w-3" />QR revoked</Badge>}
                </button>
              </div>
            );
          })}
        </div>
      )}
      <TableDialog table={dlg ? current : null} onClose={() => setDlg(null)} onChanged={load} branchId={branch._id} />
      <BulkDialog open={bulk} onClose={() => setBulk(false)} onDone={load} branchId={branch._id} />
    </div>
  );
}
