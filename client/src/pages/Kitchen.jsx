import { placeLabel } from '@/features/kitchen/place';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { AlertTriangle, BellRing, ChefHat, Flag, Maximize2, Minimize2, Printer, RefreshCw, Undo2, Volume2, VolumeX, Wifi, WifiOff, X } from 'lucide-react';
import { PERMISSIONS as P } from '@rms/shared';
import { kitchenApi, openBlob } from '@/services/api';
import { useBranch } from '@/features/branch/BranchContext';
import { useAuth } from '@/hooks/useAuth';
import { useKitchenBoard } from '@/features/kitchen/useKitchenBoard';
import { useKitchenVoice } from '@/features/kitchen/voice';
import { errorMessage } from '@/utils/errors';
import { Button } from '@/components/ui/button';
import { Badge, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { cn } from '@/lib/utils';

const RANK = { urgent: 0, high: 1, normal: 2 };
const NEXT_PRIORITY = { normal: 'high', high: 'urgent', urgent: 'normal' };
const COLUMNS = [
  ['new', 'New', 'border-t-red-500'],
  ['preparing', 'Preparing', 'border-t-blue-500'],
  ['ready', 'Ready to serve', 'border-t-green-500'],
];

const pad = (n) => String(n).padStart(2, '0');
function clock(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  return h > 0 ? `${h}:${pad(Math.floor((s % 3600) / 60))}:${pad(s % 60)}` : `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
}

function useTick(ms = 1000) {
  const [, set] = useState(0);
  useEffect(() => { const t = setInterval(() => set((n) => n + 1), ms); return () => clearInterval(t); }, [ms]);
}

function TicketCard({ t, nowMs, delayMin, canUpdate, tv, fresh, stationName, showStation, busy, onStatus, onPriority, onKot, onRepeat }) {
  const waited = nowMs - Date.parse(t.releasedAt);
  const limit = delayMin * 60_000;
  const level = t.status === 'ready' ? 'ready' : waited >= limit || t.delayed ? 'late' : waited >= limit * 0.6 ? 'warn' : 'ok';
  const timerCls = { ok: 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300', warn: 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300', late: 'bg-red-600 text-white animate-pulse', ready: 'bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300' }[level];
  const text = tv ? 'text-2xl' : 'text-base';
  return (
    <article aria-label={`${placeLabel(t)}, order ${t.orderNo}, ${t.status}`}
      className={cn('rounded-2xl border-2 bg-white p-4 shadow-sm dark:bg-charcoal-900', fresh ? 'kds-fresh border-brand-500' : 'border-neutral-200 dark:border-neutral-700', t.priority === 'urgent' && 'border-red-500', level === 'late' && 'border-red-500')}>
      <header className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
          <p className={cn('whitespace-nowrap font-extrabold leading-none', tv ? 'text-6xl' : 'text-3xl')}>{placeLabel(t)}</p>
          <span className={cn('whitespace-nowrap rounded-lg px-2.5 py-1 font-mono font-bold tabular-nums', tv ? 'text-3xl' : 'text-lg', timerCls)} title={t.status === 'ready' ? 'Time since ready' : 'Time since the order reached the kitchen'}>
            {t.status === 'ready' ? `Ready ${clock(nowMs - Date.parse(t.readyAt || t.releasedAt))}` : clock(waited)}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={cn('text-neutral-500', tv ? 'text-xl' : 'text-sm')}>#{t.orderNo}</span>
          {showStation && <span className="rounded bg-neutral-100 px-1.5 py-0.5 text-xs font-medium dark:bg-neutral-800">{stationName}</span>}
          {t.priority !== 'normal' && <Badge tone="red" className="uppercase">{t.priority}</Badge>}
          {level === 'late' && <Badge tone="red">Delayed</Badge>}
          <Badge tone={t.paymentStatus === 'paid' ? 'green' : 'neutral'}>{t.paymentStatus === 'paid' ? 'Paid' : t.paymentChoice === 'pay_after_dining' ? 'Pay after' : 'Unpaid'}</Badge>
        </div>
      </header>

      <ul className="mt-3 space-y-2">
        {t.items.map((i, idx) => (
          <li key={idx} className="flex gap-3">
            <span className={cn('min-w-[2ch] text-right font-extrabold tabular-nums text-brand-600', tv ? 'text-5xl' : 'text-3xl')}>{i.quantity}×</span>
            <div className="min-w-0">
              <p className={cn('font-semibold leading-tight', tv ? 'text-4xl' : 'text-xl')}>{i.name}{i.size && <span className="font-medium text-neutral-500"> · {i.size}</span>}</p>
              {i.addOns.length > 0 && <p className={cn('text-neutral-600 dark:text-neutral-400', text)}>+ {i.addOns.join(', ')}</p>}
              {i.notes && <p className={cn('mt-0.5 inline-block rounded bg-amber-100 px-1.5 font-medium text-amber-900 dark:bg-amber-900/40 dark:text-amber-200', text)}>⚠ {i.notes}</p>}
            </div>
          </li>
        ))}
      </ul>
      {t.specialInstructions && <p className={cn('mt-3 rounded-lg bg-amber-50 p-2 font-medium text-amber-900 dark:bg-amber-900/30 dark:text-amber-200', text)}>Instruction: {t.specialInstructions}</p>}

      <footer className="mt-4 flex flex-wrap items-center gap-2">
        {canUpdate && t.status === 'new' && <>
          <Button size="lg" className={cn('flex-1', tv && 'h-16 text-2xl')} loading={busy} onClick={() => onStatus(t, 'preparing')}>Start cooking</Button>
          <Button size="lg" variant="outline" className={cn(tv && 'h-16 text-2xl')} disabled={busy} onClick={() => onStatus(t, 'ready')}>Ready</Button>
        </>}
        {canUpdate && t.status === 'preparing' && <>
          <Button size="lg" className={cn('flex-1 bg-green-600 hover:bg-green-700', tv && 'h-16 text-2xl')} loading={busy} onClick={() => onStatus(t, 'ready')}>Mark ready</Button>
          <Button size="lg" variant="outline" aria-label="Take back to new" title="Take back to new" disabled={busy} onClick={() => onStatus(t, 'new')}><Undo2 size={18} /></Button>
        </>}
        {canUpdate && t.status === 'ready' && <Button size="lg" variant="outline" className="flex-1" disabled={busy} onClick={() => onStatus(t, 'preparing')}><Undo2 size={18} />Back to cooking</Button>}
        {t.status === 'ready' && !canUpdate && <p className="text-sm font-medium text-green-700 dark:text-green-400">Waiting to be served</p>}
        <div className="ml-auto flex gap-1">
          {canUpdate && <Button size="icon" variant="ghost" aria-label={`Priority ${t.priority}. Click to change`} title={`Priority: ${t.priority}`} onClick={() => onPriority(t)}><Flag size={18} className={t.priority === 'normal' ? '' : 'fill-red-500 text-red-500'} /></Button>}
          <Button size="icon" variant="ghost" aria-label="Repeat announcement" title="Repeat announcement" onClick={() => onRepeat(t)}><Volume2 size={18} /></Button>
          <Button size="icon" variant="ghost" aria-label="Print KOT" title="Print KOT" onClick={() => onKot(t)}><Printer size={18} /></Button>
        </div>
      </footer>
    </article>
  );
}

export default function Kitchen() {
  const { branch } = useBranch();
  const { can } = useAuth();
  const canUpdate = can(P.KITCHEN_UPDATE);
  const [station, setStation] = useState('all');
  const [tv, setTv] = useState(false);
  const [alerts, setAlerts] = useState([]);
  const [fresh, setFresh] = useState({});
  const [busy, setBusy] = useState({});
  const [notifPerm, setNotifPerm] = useState(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
  const stationRef = useRef('all');
  stationRef.current = station;
  useTick(1000);

  const voice = useKitchenVoice();

  const pushAlert = useCallback((a) => {
    const id = `${a.kind}-${a.orderId}-${Date.now()}`;
    setAlerts((list) => [{ ...a, id }, ...list].slice(0, 4));
    setTimeout(() => setAlerts((list) => list.filter((x) => x.id !== id)), a.kind === 'new' ? 12_000 : 9_000);
    if (document.hidden && notifPerm === 'granted') { try { new Notification(a.title, { body: a.detail, tag: id }); } catch { /* not allowed */ } }
  }, [notifPerm]);

  const onNewOrders = useCallback((groups) => {
    for (const g of groups) {
      const mine = stationRef.current === 'all' ? g.tickets : g.tickets.filter((t) => t.station === stationRef.current);
      if (!mine.length) continue;
      const items = mine.flatMap((t) => t.items);
      voice.announceOrder({ orderId: g.orderId, station: stationRef.current, tableNumber: g.tableNumber, items, specialInstructions: g.specialInstructions });
      pushAlert({ kind: 'new', orderId: g.orderId, title: `New order - ${placeLabel(g)}`, detail: items.map((i) => `${i.quantity}× ${i.name}${i.size ? ` (${i.size})` : ''}`).join(', '), recovered: g.recovered });
      setFresh((f) => ({ ...f, ...Object.fromEntries(mine.map((t) => [t._id, Date.now()])) }));
      setTimeout(() => setFresh((f) => { const n = { ...f }; mine.forEach((t) => delete n[t._id]); return n; }), 15_000);
    }
  }, [voice, pushAlert]);
  const onCancelled = useCallback((g) => {
    voice.announceCancelled(g);
    pushAlert({ kind: 'cancel', orderId: g.orderId, title: `Order cancelled - ${placeLabel(g)}`, detail: `#${g.orderNo} was cancelled. Stop preparing it.` });
  }, [voice, pushAlert]);
  const onDelayed = useCallback((g) => {
    voice.announceDelayed(g);
    pushAlert({ kind: 'delay', orderId: g.orderId, title: `Delayed - ${placeLabel(g)}`, detail: `#${g.orderNo} has been waiting ${g.waitedMin} min` });
  }, [voice, pushAlert]);

  const board = useKitchenBoard({ branchId: branch?._id, onNewOrders, onCancelled, onDelayed });

  // First time on this device: start from the restaurant's configured voice language/volume.
  const applied = useRef(false);
  useEffect(() => {
    if (board.loaded && board.voice && !applied.current && !voice.hasSavedPrefs) {
      applied.current = true;
      voice.setLang(board.voice.language); voice.setEnabled(board.voice.enabled); voice.setVolume(board.voice.volume);
    }
  }, [board.loaded, board.voice, voice]);

  useEffect(() => {
    if (!tv) return undefined;
    const onKey = (e) => e.key === 'Escape' && setTv(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tv]);
  const toggleTv = async () => {
    const next = !tv;
    setTv(next);
    try { if (next) await document.documentElement.requestFullscreen?.(); else if (document.fullscreenElement) await document.exitFullscreen(); } catch { /* fullscreen is optional */ }
  };

  const stationName = useMemo(() => Object.fromEntries(board.stations.map((s) => [s.key, s.name])), [board.stations]);
  const all = useMemo(() => Object.values(board.tickets), [board.tickets]);
  const counts = useMemo(() => { const c = { all: all.length }; for (const t of all) c[t.station] = (c[t.station] || 0) + 1; return c; }, [all]);
  const shown = station === 'all' ? all : all.filter((t) => t.station === station);
  const byCol = (s) => shown.filter((t) => t.status === s).sort((a, b) => RANK[a.priority] - RANK[b.priority] || a.seq - b.seq);

  const setStatus = async (t, status) => {
    setBusy((b) => ({ ...b, [t._id]: true }));
    try { const r = await kitchenApi.setStatus(t._id, status); board.upsert(r.ticket); } catch (e) { toast.error(errorMessage(e)); board.refresh(); } finally { setBusy((b) => ({ ...b, [t._id]: false })); }
  };
  const cyclePriority = async (t) => {
    try { await kitchenApi.setPriority(t._id, NEXT_PRIORITY[t.priority]); } catch (e) { toast.error(errorMessage(e)); }
  };
  const kot = (t) => openBlob(`/api/kitchen/tickets/${t._id}/kot`).catch((e) => toast.error(errorMessage(e, 'Could not open the KOT')));
  const repeatTicket = (t) => {
    if (!voice.unlocked) { toast.info('Press "Enable sound" first'); return; }
    if (!voice.enabled) { toast.info('Voice alerts are switched off'); return; }
    const orderTickets = all.filter((x) => x.orderId === t.orderId && (station === 'all' || x.station === station));
    voice.announceOrder({ orderId: `${t.orderId}:repeat:${Date.now()}`, station, tableNumber: t.tableNumber, items: orderTickets.flatMap((x) => x.items), specialInstructions: t.specialInstructions });
  };
  const askNotifications = async () => { try { setNotifPerm(await Notification.requestPermission()); } catch { /* unsupported */ } };

  const connectionPill = board.connection === 'live'
    ? <span className="inline-flex items-center gap-1.5 rounded-full bg-green-100 px-2.5 py-1 text-xs font-semibold text-green-800 dark:bg-green-900/40 dark:text-green-300"><Wifi size={14} />Live</span>
    : <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-800 dark:bg-amber-900/40 dark:text-amber-300" role="status"><WifiOff size={14} />{board.connection === 'connecting' ? 'Connecting…' : 'Offline - reconnecting'}</span>;

  const content = (
    <div className={cn('space-y-4', tv && 'min-h-dvh p-4')}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className={cn('flex items-center gap-2 font-bold', tv ? 'text-3xl' : 'text-xl')}><ChefHat />Kitchen display</h1>
          <p className="text-sm text-neutral-500">{branch?.name} · {all.filter((t) => t.status === 'new').length} new · {all.filter((t) => t.status === 'preparing').length} cooking · {all.filter((t) => t.status === 'ready').length} ready</p>
        </div>
        <div className="flex items-center gap-2">
          {connectionPill}
          <Button variant="outline" size="icon" aria-label="Refresh" onClick={board.refresh}><RefreshCw size={16} /></Button>
          <Button variant="outline" onClick={toggleTv} aria-pressed={tv}>{tv ? <><Minimize2 size={16} />Exit TV mode</> : <><Maximize2 size={16} />TV mode</>}</Button>
        </div>
      </div>

      {/* Sound controls */}
      <section aria-label="Voice alerts" className="rounded-2xl border border-neutral-200 bg-white p-3 dark:border-neutral-700 dark:bg-charcoal-900">
        {!voice.unlocked ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button size="lg" onClick={voice.unlock}><Volume2 size={20} />Enable sound alerts</Button>
            <p className="text-sm text-neutral-600 dark:text-neutral-400">Browsers keep sound off until you tap once. New orders still flash on screen meanwhile.</p>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <button onClick={() => voice.setEnabled(!voice.enabled)} aria-pressed={voice.enabled} className={cn('inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-semibold', voice.enabled ? 'bg-green-600 text-white' : 'bg-neutral-200 dark:bg-neutral-700')}>
              {voice.enabled ? <><Volume2 size={16} />Voice on</> : <><VolumeX size={16} />Voice off</>}
            </button>
            <div className="inline-flex overflow-hidden rounded-lg border border-neutral-300 dark:border-neutral-600" role="group" aria-label="Announcement language">
              {[['en', 'English'], ['hi', 'हिंदी']].map(([v, l]) => <button key={v} aria-pressed={voice.lang === v} onClick={() => voice.setLang(v)} className={cn('px-3 py-2 text-sm font-medium', voice.lang === v ? 'bg-brand-500 text-white' : '')}>{l}</button>)}
            </div>
            <label className="flex items-center gap-2 text-sm">Volume
              <input type="range" min="0" max="1" step="0.05" value={voice.volume} onChange={(e) => voice.setVolume(Number(e.target.value))} className="w-32 accent-orange-500" aria-label="Volume" />
              <span className="w-9 tabular-nums">{Math.round(voice.volume * 100)}%</span>
            </label>
            <Button variant="outline" onClick={voice.test}>Test voice</Button>
            <Button variant="outline" onClick={() => (voice.repeat() ? null : toast.info('Nothing to repeat yet'))}>Repeat last</Button>
            {voice.queued > 0 && <Badge tone="brand">{voice.queued} in queue</Badge>}
          </div>
        )}
        {voice.unlocked && voice.problem && <p className="mt-2 flex items-center gap-1.5 text-sm text-amber-700 dark:text-amber-400" role="status"><AlertTriangle size={15} />{voice.problem}</p>}
        {!voice.canSpeak && <p className="mt-2 flex items-center gap-1.5 text-sm font-medium text-red-600" role="alert"><AlertTriangle size={15} />Voice is not available in this browser - you will get a chime and on-screen alerts only.</p>}
        {voice.canSpeak && voice.lang === 'hi' && !voice.hasHindiVoice && !voice.problem && <p className="mt-2 flex items-center gap-1.5 text-sm text-amber-700 dark:text-amber-400"><AlertTriangle size={15} />No Hindi voice found on this device; English will be spoken instead.</p>}
        {notifPerm === 'default' && <button onClick={askNotifications} className="mt-2 text-sm font-medium text-brand-600 underline">Also notify me when this tab is in the background</button>}
      </section>

      {/* Visual alerts: always shown, whether or not sound works */}
      <div className="space-y-2" aria-live="assertive" role="log" aria-label="Order alerts">
        {board.recovered > 0 && (
          <div className="flex items-center justify-between rounded-xl bg-blue-600 p-3 text-white">
            <p className="font-medium">Connection was interrupted - {board.recovered} order{board.recovered > 1 ? 's' : ''} recovered. Check the New column.</p>
            <button aria-label="Dismiss" onClick={board.clearRecovered}><X size={18} /></button>
          </div>
        )}
        {alerts.map((a) => (
          <div key={a.id} className={cn('flex items-start justify-between gap-3 rounded-xl p-3 text-white shadow-lg', a.kind === 'new' ? 'bg-brand-600 kds-flash' : a.kind === 'cancel' ? 'bg-red-600' : 'bg-amber-600')}>
            <div className="flex items-start gap-3"><BellRing className="mt-0.5 shrink-0" /><div><p className={cn('font-bold', tv ? 'text-2xl' : 'text-lg')}>{a.title}{a.recovered && ' (recovered)'}</p><p className={cn('opacity-95', tv ? 'text-xl' : 'text-sm')}>{a.detail}</p></div></div>
            <button aria-label="Dismiss alert" onClick={() => setAlerts((l) => l.filter((x) => x.id !== a.id))}><X size={18} /></button>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2" role="tablist" aria-label="Kitchen station">
        {[{ key: 'all', name: 'All stations' }, ...board.stations].map((s) => (
          <button key={s.key} role="tab" aria-selected={station === s.key} onClick={() => setStation(s.key)} className={cn('inline-flex items-center gap-2 rounded-full px-4 py-2 font-medium', tv ? 'text-xl' : 'text-sm', station === s.key ? 'bg-brand-500 text-white' : 'bg-neutral-100 dark:bg-neutral-800')}>
            {s.name}<span className={cn('rounded-full px-2 text-xs tabular-nums', station === s.key ? 'bg-white/25' : 'bg-neutral-200 dark:bg-neutral-700')}>{counts[s.key] || 0}</span>
          </button>
        ))}
      </div>

      {board.error && !board.loaded && <ErrorState message={board.error} onRetry={board.refresh} />}
      {!board.loaded && !board.error && <div className="grid gap-4 lg:grid-cols-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-72" />)}</div>}
      {board.loaded && (
        <>
          {board.error && <p className="rounded-lg bg-amber-50 p-2 text-sm text-amber-800 dark:bg-amber-900/30 dark:text-amber-200" role="status">Could not refresh just now ({board.error}). Showing the last known orders.</p>}
          {shown.length === 0 && <EmptyState icon={ChefHat} title="No active orders" description="New orders appear here the moment a guest places them - no refresh needed." />}
          <div className={cn('grid gap-4', shown.length === 0 ? 'hidden' : 'lg:grid-cols-3')}>
            {COLUMNS.map(([status, label, accent]) => {
              const list = byCol(status);
              return (
                <section key={status} aria-label={`${label} orders`} className={cn('min-w-0 rounded-2xl border-t-4 bg-neutral-50 p-3 dark:bg-charcoal-950/60', accent)}>
                  <h2 className={cn('mb-3 flex items-center justify-between font-bold', tv ? 'text-2xl' : 'text-lg')}>{label}<span className="rounded-full bg-neutral-200 px-2.5 text-sm tabular-nums dark:bg-neutral-700">{list.length}</span></h2>
                  <div className="space-y-3">
                    {list.map((t) => (
                      <TicketCard key={t._id} t={t} nowMs={board.now()} delayMin={board.delayedAfterMin} canUpdate={canUpdate} tv={tv} fresh={Boolean(fresh[t._id])}
                        stationName={stationName[t.station] || t.station} showStation={station === 'all'} busy={Boolean(busy[t._id])}
                        onStatus={setStatus} onPriority={cyclePriority} onKot={kot} onRepeat={repeatTicket} />
                    ))}
                    {list.length === 0 && <p className="py-6 text-center text-sm text-neutral-400">Nothing here</p>}
                  </div>
                </section>
              );
            })}
          </div>
        </>
      )}
    </div>
  );

  return tv ? <div className="dark fixed inset-0 z-[60] overflow-auto bg-charcoal-950 text-neutral-100">{content}</div> : content;
}
