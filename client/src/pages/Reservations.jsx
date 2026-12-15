import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { CalendarClock, Footprints, Phone, Plus, Users } from 'lucide-react';
import { reservationsApi } from '@/services/api';
import { useBranch } from '@/features/branch/BranchContext';
import { errorMessage } from '@/utils/errors';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { Tabs, addDays, fmtDate, fmtTime, today } from '@/components/ui/tabs';
import { useLive } from '@/features/staff/useLive';

const TONE = { pending: 'neutral', confirmed: 'brand', seated: 'green', completed: 'neutral', cancelled: 'red', no_show: 'red' };
const LABEL = { pending: 'Waiting', confirmed: 'Confirmed', seated: 'Seated', completed: 'Finished', cancelled: 'Cancelled', no_show: 'No-show' };
const toIso = (day, time) => new Date(`${day}T${time}:00`).toISOString();
const roundedNowPlus = (min) => { const d = new Date(Date.now() + min * 60_000); d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0); return d.toTimeString().slice(0, 5); };

function useLoad(fn, deps) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async () => { try { setData(await fn()); setError(null); } catch (e) { setError(errorMessage(e)); } }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setData(null); load(); }, [load]);
  return { data, error, reload: load };
}
const Loading = () => <div className="space-y-2">{[1, 2, 3].map((i) => <Skeleton key={i} className="h-16 w-full" />)}</div>;

// ---------------------------------------------------------------------------------------------
function BookingDialog({ open, branchId, defaultDate, onClose, onSaved }) {
  const [f, setF] = useState(null);
  const [free, setFree] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (open) { setF({ customerName: '', phone: '', guests: '2', date: defaultDate > today() ? defaultDate : today(), time: roundedNowPlus(60), table: '', notes: '' }); setFree(null); } }, [open, defaultDate]);
  const guests = Number(f?.guests) || 0;
  useEffect(() => {
    if (!f || guests < 1 || !f.date || !f.time) return undefined;
    let live = true;
    const t = setTimeout(() => reservationsApi.availability({ branch: branchId, start: toIso(f.date, f.time), guests }).then((r) => live && setFree(r.tables)).catch(() => live && setFree([])), 250);
    return () => { live = false; clearTimeout(t); };
  }, [f?.date, f?.time, guests, branchId]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!open || !f) return null;
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setBusy(true);
    try {
      const r = await reservationsApi.create({ branch: branchId, customerName: f.customerName.trim(), phone: f.phone.trim(), guests, start: toIso(f.date, f.time), table: f.table || undefined, notes: f.notes.trim() || undefined });
      toast.success(`Booked table ${r.table.number} for ${r.customerName}`); onSaved(); onClose();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const ok = f.customerName.trim() && f.phone.trim().length >= 7 && guests >= 1;
  return (
    <Dialog open onClose={onClose} title="New reservation" footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!ok || (free && free.length === 0)} onClick={save}>Book table</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Guest name" htmlFor="rb-name"><Input id="rb-name" value={f.customerName} maxLength={80} onChange={set('customerName')} /></Field>
        <Field label="Mobile number" htmlFor="rb-phone"><Input id="rb-phone" type="tel" inputMode="tel" value={f.phone} onChange={set('phone')} placeholder="98765 43210" /></Field>
        <Field label="Guests" htmlFor="rb-guests"><Input id="rb-guests" type="number" min={1} max={100} value={f.guests} onChange={set('guests')} /></Field>
        <Field label="Date" htmlFor="rb-date"><Input id="rb-date" type="date" min={today()} value={f.date} onChange={set('date')} /></Field>
        <Field label="Time" htmlFor="rb-time"><Input id="rb-time" type="time" step={900} value={f.time} onChange={set('time')} /></Field>
        <Field label="Table" htmlFor="rb-table" hint={free ? (free.length ? `${free.length} free at this time` : 'No table is free at this time') : 'Checking…'}>
          <Select id="rb-table" value={f.table} onChange={set('table')}><option value="">Best fit (automatic)</option>{(free || []).map((t) => <option key={t._id} value={t._id}>Table {t.number} · seats {t.capacity}{t.area ? ` · ${t.area}` : ''}</option>)}</Select>
        </Field>
        <div className="sm:col-span-2"><Field label="Notes" htmlFor="rb-notes"><Input id="rb-notes" value={f.notes} maxLength={300} onChange={set('notes')} placeholder="Birthday, high chair, window seat…" /></Field></div>
      </div>
    </Dialog>
  );
}

function PartyDialog({ mode, branchId, onClose, onDone }) {
  const [f, setF] = useState({ customerName: '', phone: '', guests: '2', table: '' });
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (mode) setF({ customerName: '', phone: '', guests: '2', table: '' }); }, [mode]);
  if (!mode) return null;
  const walk = mode === 'walkin';
  const go = async () => {
    setBusy(true);
    try {
      if (walk) { const r = await reservationsApi.walkIn({ branch: branchId, customerName: f.customerName.trim() || undefined, phone: f.phone.trim() || undefined, guests: Number(f.guests) }); toast.success(`Seated at table ${r.table}`); }
      else { await reservationsApi.addWaiting({ branch: branchId, customerName: f.customerName.trim(), phone: f.phone.trim(), guests: Number(f.guests) }); toast.success('Added to the waiting list'); }
      onDone(); onClose();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const ok = Number(f.guests) >= 1 && (walk || (f.customerName.trim() && f.phone.trim().length >= 7));
  return (
    <Dialog open onClose={onClose} title={walk ? 'Walk-in guests' : 'Add to waiting list'} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button loading={busy} disabled={!ok} onClick={go}>{walk ? 'Seat now' : 'Add to list'}</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={walk ? 'Name (optional)' : 'Name'} htmlFor="pd-name"><Input id="pd-name" value={f.customerName} maxLength={80} onChange={(e) => setF({ ...f, customerName: e.target.value })} /></Field>
        <Field label={walk ? 'Mobile (optional)' : 'Mobile number'} htmlFor="pd-phone"><Input id="pd-phone" type="tel" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Guests" htmlFor="pd-guests"><Input id="pd-guests" type="number" min={1} max={100} value={f.guests} onChange={(e) => setF({ ...f, guests: e.target.value })} /></Field>
      </div>
      {walk && <p className="mt-3 text-xs text-neutral-500">The smallest free table that fits is used. If none is free, add them to the waiting list instead.</p>}
    </Dialog>
  );
}

// ---------------------------------------------------------------------------------------------
function DayTab({ branchId, date, setDate, bump }) {
  const { data, error, reload } = useLoad(() => reservationsApi.list({ branch: branchId, date }), [branchId, date, bump]);
  useLive({ events: ['reservation:created', 'reservation:updated', 'table:updated'], refresh: reload });
  const [busy, setBusy] = useState(null);
  const [cancel, setCancel] = useState(null);
  const act = async (r, fn, ok) => { setBusy(r._id); try { const out = await fn(); toast.success(typeof ok === 'function' ? ok(out) : ok); reload(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(null); } };
  const now = Date.now();
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2"><Button size="icon" variant="outline" aria-label="Previous day" onClick={() => setDate(addDays(date, -1))}>‹</Button><Input aria-label="Date" type="date" className="w-44" value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /><Button size="icon" variant="outline" aria-label="Next day" onClick={() => setDate(addDays(date, 1))}>›</Button>{date !== today() && <Button size="sm" variant="ghost" onClick={() => setDate(today())}>Today</Button>}</div>
      {error ? <ErrorState message={error} onRetry={reload} /> : !data ? <Loading /> : data.length === 0 ? <EmptyState icon={CalendarClock} title="Nothing booked for this day" description="Use New reservation to take a booking, or Walk-in to seat guests who just arrived." /> : (
        <div className="space-y-2">{data.map((r) => {
          const open = ['pending', 'confirmed'].includes(r.status);
          const due = open && new Date(r.start).getTime() <= now;
          return (
            <Card key={r._id} className={`flex flex-wrap items-center gap-3 p-3 ${due ? 'ring-2 ring-amber-400/70' : ''}`}>
              <div className="w-20 text-center"><p className="text-lg font-bold leading-tight">{fmtTime(r.start)}</p><p className="text-xs text-neutral-500">until {fmtTime(r.end)}</p></div>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-2 font-semibold">{r.customerName}<Badge tone={TONE[r.status]}>{LABEL[r.status]}</Badge>{r.kind === 'walk_in' && <Badge>Walk-in</Badge>}{due && <Badge tone="brand">Due now</Badge>}</p>
                <p className="flex flex-wrap items-center gap-x-3 text-sm text-neutral-500"><span className="flex items-center gap-1"><Users className="h-3.5 w-3.5" aria-hidden />{r.guests}</span><span>Table {r.table?.number ?? '—'}</span>{r.phone && <a className="flex items-center gap-1 hover:underline" href={`tel:${r.phone}`}><Phone className="h-3.5 w-3.5" aria-hidden />{r.phone}</a>}{r.notes && <span>“{r.notes}”</span>}</p>
              </div>
              {open && <>
                <Button size="sm" loading={busy === r._id} onClick={() => act(r, () => reservationsApi.seat(r._id), (o) => `Seated at table ${o.table}`)}>Seat</Button>
                {due && <Button size="sm" variant="outline" disabled={busy === r._id} onClick={() => act(r, () => reservationsApi.noShow(r._id), 'Marked as no-show')}>No-show</Button>}
                <Button size="sm" variant="ghost" disabled={busy === r._id} onClick={() => setCancel({ r, reason: '' })}>Cancel</Button>
              </>}
            </Card>);
        })}</div>
      )}
      <Dialog open={!!cancel} onClose={() => setCancel(null)} title={cancel ? `Cancel ${cancel.r.customerName}'s booking?` : ''} footer={<><Button variant="outline" onClick={() => setCancel(null)}>Keep it</Button><Button variant="danger" onClick={() => { const c = cancel; setCancel(null); act(c.r, () => reservationsApi.cancel(c.r._id, c.reason.trim() || undefined), 'Reservation cancelled'); }}>Cancel booking</Button></>}>
        {cancel && <Field label="Reason (optional)" htmlFor="rc-why"><Input id="rc-why" maxLength={200} value={cancel.reason} onChange={(e) => setCancel({ ...cancel, reason: e.target.value })} placeholder="Guest called to cancel" /></Field>}
      </Dialog>
    </div>
  );
}

function WaitlistTab({ branchId, bump, onChange }) {
  const { data, error, reload } = useLoad(() => reservationsApi.waitlist(branchId), [branchId, bump]);
  useLive({ events: ['reservation:created', 'reservation:updated', 'table:updated'], refresh: reload });
  const [busy, setBusy] = useState(null);
  const act = async (w, fn, ok) => { setBusy(w._id); try { await fn(); toast.success(ok); reload(); onChange(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(null); } };
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <Loading />;
  if (!data.length) return <EmptyState icon={Footprints} title="Nobody is waiting" description="When every table that fits is taken, add the party here and seat them as soon as a table frees up." />;
  return (
    <div className="space-y-2">{data.map((w, i) => (
      <Card key={w._id} className={`flex flex-wrap items-center gap-3 p-3 ${w.suggestedTable ? 'ring-2 ring-green-500/60' : ''}`}>
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-neutral-100 font-bold dark:bg-neutral-800">{i + 1}</span>
        <div className="min-w-0 flex-1"><p className="font-semibold">{w.customerName} <span className="font-normal text-neutral-500">· {w.guests} guests · waiting {w.waitingMin} min</span></p><a className="text-sm text-neutral-500 hover:underline" href={`tel:${w.phone}`}>{w.phone}</a></div>
        {w.suggestedTable ? <Button size="sm" loading={busy === w._id} onClick={() => act(w, () => reservationsApi.seat(w._id, w.suggestedTable._id), `Seated at table ${w.suggestedTable.number}`)}>Seat at table {w.suggestedTable.number}</Button> : <Badge>No table yet</Badge>}
        <Button size="sm" variant="ghost" disabled={busy === w._id} onClick={() => act(w, () => reservationsApi.removeWaiting(w._id, 'Left the queue'), 'Removed from the list')}>Remove</Button>
      </Card>))}</div>
  );
}

export default function Reservations() {
  const { branch } = useBranch();
  const [tab, setTab] = useState('day');
  const [date, setDate] = useState(today());
  const [dlg, setDlg] = useState(null); // 'book' | 'walkin' | 'wait'
  const [bump, setBump] = useState(0);
  const waiting = useLoad(() => (branch ? reservationsApi.waitlist(branch._id).then((l) => l.length) : 0), [branch?._id, bump]);
  if (!branch) return <EmptyState icon={CalendarClock} title="Choose a branch" />;
  const refresh = () => setBump((b) => b + 1);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-bold">Reservations</h1><p className="text-sm text-neutral-500">Bookings, walk-ins and the waiting list for {branch.name}. Two bookings can never share a table at the same time.</p></div>
        <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setDlg('wait')}>Waiting list</Button><Button variant="outline" onClick={() => setDlg('walkin')}><Footprints className="h-4 w-4" /> Walk-in</Button><Button onClick={() => setDlg('book')}><Plus className="h-4 w-4" /> New reservation</Button></div>
      </div>
      <Tabs value={tab} onChange={setTab} tabs={[['day', 'Bookings'], ['waitlist', 'Waiting list', waiting.data]]} />
      {tab === 'day' && <DayTab branchId={branch._id} date={date} setDate={setDate} bump={bump} />}
      {tab === 'waitlist' && <WaitlistTab branchId={branch._id} bump={bump} onChange={refresh} />}
      <BookingDialog open={dlg === 'book'} branchId={branch._id} defaultDate={date} onClose={() => setDlg(null)} onSaved={refresh} />
      <PartyDialog mode={dlg === 'walkin' || dlg === 'wait' ? dlg : null} branchId={branch._id} onClose={() => setDlg(null)} onDone={() => { refresh(); if (dlg === 'wait') setTab('waitlist'); }} />
    </div>
  );
}
