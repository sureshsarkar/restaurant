import { useCallback, useEffect, useMemo, useState } from 'react';
import { LayoutGrid, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { floorApi } from '@/services/api';
import { useBranch } from '@/features/branch/BranchContext';
import { useAuth } from '@/hooks/useAuth';
import { errorMessage } from '@/utils/errors';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { useLive } from '@/features/staff/useLive';
import { StatusLegend } from '@/features/staff/tableStyles';
import TableSheet, { TableTile } from '@/features/staff/TableSheet';
import { cn } from '@/lib/utils';

const EVENTS = ['table:updated', 'order:created', 'order:updated', 'order:ready', 'order:served', 'order:cancelled', 'order:completed', 'payment:success', 'waiter:requested', 'bill:requested', 'request:updated'];

/** The restaurant floor at a glance: every table, its colour, its guests, and what is owed. Tap a table to work with it. */
export default function Floor() {
  const { branch } = useBranch();
  const { user } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [area, setArea] = useState('all');
  const [open, setOpen] = useState(null);
  const [, setTick] = useState(0);

  const load = useCallback(async () => {
    if (!branch) return;
    try { setData(await floorApi.floor(branch._id)); setError(null); } catch (e) { setError(errorMessage(e)); }
  }, [branch]);
  useEffect(() => { setData(null); load(); }, [load]);
  const connection = useLive({ events: EVENTS, refresh: load, enabled: !!branch });
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);

  const tables = data?.tables || [];
  const offset = data ? data.serverNow - Date.now() : 0;
  const now = Date.now() + offset; // server clock, so a tablet with a wrong time still shows right durations
  const areas = useMemo(() => [...new Set(tables.map((t) => t.area).filter(Boolean))], [tables]);
  const shown = tables.filter((t) => area === 'all' || t.area === area);
  const counts = useMemo(() => tables.reduce((a, t) => { a[t.status] = (a[t.status] || 0) + 1; return a; }, {}), [tables]);

  if (error && !data) return <ErrorState message={error} onRetry={load} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h1 className="text-2xl font-bold">Floor plan</h1><p className="text-sm text-neutral-500">{branch?.name} · live · {tables.filter((t) => t.session && !t.mergedInto).length} of {tables.filter((t) => !t.mergedInto).length} tables in use</p></div>
        <div className="flex items-center gap-2">
          <span className={cn('flex items-center gap-1 text-xs', connection === 'live' ? 'text-green-600' : 'text-amber-600')}>{connection === 'live' ? <Wifi className="h-4 w-4" /> : <WifiOff className="h-4 w-4" />}{connection === 'live' ? 'Live' : 'Reconnecting…'}</span>
          <Button variant="outline" size="sm" onClick={load}><RefreshCw className="h-4 w-4" /> Refresh</Button>
        </div>
      </div>
      <Card className="p-3"><StatusLegend counts={counts} /></Card>
      {areas.length > 0 && (
        <div className="flex gap-2 overflow-x-auto" role="tablist" aria-label="Areas">
          {['all', ...areas].map((a) => <button key={a} role="tab" aria-selected={area === a} onClick={() => setArea(a)} className={cn('whitespace-nowrap rounded-full border px-3 py-1.5 text-sm capitalize', area === a ? 'border-brand-500 bg-brand-500 text-white' : 'border-neutral-300 dark:border-neutral-700')}>{a === 'all' ? 'All areas' : a}</button>)}
        </div>
      )}
      {!data ? <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">{[...Array(8)].map((_, i) => <Skeleton key={i} className="h-28" />)}</div>
        : !shown.length ? <Card><EmptyState icon={LayoutGrid} title="No tables yet" description="Add tables under Tables & QR to see them here." /></Card>
          : <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">{shown.map((t) => <TableTile key={t._id} t={t} now={now} mineId={user._id} onClick={setOpen} />)}</div>}
      {open && <TableSheet table={open} tables={tables} branchId={branch._id} now={now} onClose={() => setOpen(null)} onChanged={load} />}
    </div>
  );
}
