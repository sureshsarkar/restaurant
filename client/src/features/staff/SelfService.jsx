import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { CalendarDays, LogIn, LogOut } from 'lucide-react';
import { employeesApi } from '@/services/api';
import { errorMessage } from '@/utils/errors';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardContent, CardHeader, CardTitle, ErrorState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input } from '@/components/ui/input';
import { addDays, fmtDate, fmtTime, today } from '@/components/ui/tabs';

const LEAVE_TONE = { pending: 'brand', approved: 'green', rejected: 'red' };

/** What every staff member can do for themselves: clock in and out, see their shifts, ask for leave. */
export default function SelfService() {
  const [att, setAtt] = useState(null);
  const [shifts, setShifts] = useState(null);
  const [leaves, setLeaves] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(null);

  const load = useCallback(async () => {
    try {
      const [a, s, l] = await Promise.all([employeesApi.myAttendance(), employeesApi.myShifts({ from: today(), to: addDays(today(), 7) }), employeesApi.myLeaves()]);
      setAtt(a); setShifts(s); setLeaves(l); setError(null);
    } catch (e) { setError(errorMessage(e)); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const clock = async (out) => {
    setBusy(true);
    try { await (out ? employeesApi.checkOut() : employeesApi.checkIn()); toast.success(out ? 'Checked out. Thank you!' : 'Checked in. Have a good shift!'); await load(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const sendLeave = async () => {
    setBusy(true);
    try { await employeesApi.requestLeave({ from: ask.from, to: ask.to, reason: ask.reason.trim() }); toast.success('Leave requested'); setAsk(null); await load(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };

  if (error) return <Card><CardContent className="pt-5"><ErrorState message={error} onRetry={load} /></CardContent></Card>;
  if (!att) return <Skeleton className="h-40 w-full" />;
  const t = att.today;
  const state = t.checkIn && !t.checkOut ? 'in' : t.checkOut ? 'done' : t.status === 'leave' ? 'leave' : 'out';
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <Card>
        <CardHeader><CardTitle>Today</CardTitle></CardHeader>
        <CardContent className="space-y-4">
          <p className="text-sm text-neutral-600 dark:text-neutral-300">
            {state === 'in' && <>You checked in at <b>{fmtTime(t.checkIn)}</b>.</>}
            {state === 'done' && <>Worked <b>{Math.floor(t.workedMin / 60)}h {t.workedMin % 60}m</b> ({fmtTime(t.checkIn)} – {fmtTime(t.checkOut)}).</>}
            {state === 'leave' && <>You are on approved leave today.</>}
            {state === 'out' && <>You have not checked in yet.</>}
          </p>
          {state === 'out' && <Button loading={busy} onClick={() => clock(false)}><LogIn className="h-4 w-4" /> Check in</Button>}
          {state === 'in' && <Button variant="outline" loading={busy} onClick={() => clock(true)}><LogOut className="h-4 w-4" /> Check out</Button>}
          <div>
            <p className="mb-1 text-sm font-medium">My shifts this week</p>
            {!shifts?.length ? <p className="text-sm text-neutral-500">No shifts scheduled.</p> : <ul className="space-y-1 text-sm">{shifts.map((s) => <li key={s._id} className="flex justify-between"><span>{fmtDate(s.date)}</span><span className="text-neutral-500">{s.startTime} – {s.endTime}</span></li>)}</ul>}
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><div className="flex items-center justify-between"><CardTitle>My leave</CardTitle><Button size="sm" variant="outline" onClick={() => setAsk({ from: addDays(today(), 1), to: addDays(today(), 1), reason: '' })}><CalendarDays className="h-4 w-4" /> Request</Button></div></CardHeader>
        <CardContent>
          {!leaves?.length ? <p className="text-sm text-neutral-500">No leave requests.</p> : (
            <ul className="space-y-2 text-sm">{leaves.slice(0, 6).map((l) => <li key={l._id} className="flex items-center justify-between gap-2"><span>{fmtDate(l.from)}{l.to !== l.from && ` – ${fmtDate(l.to)}`}<span className="text-neutral-500"> · {l.reason}</span></span><Badge tone={LEAVE_TONE[l.status]} className="capitalize">{l.status}</Badge></li>)}</ul>
          )}
        </CardContent>
      </Card>
      <Dialog open={!!ask} onClose={() => setAsk(null)} title="Request leave" footer={<><Button variant="outline" onClick={() => setAsk(null)}>Cancel</Button><Button loading={busy} disabled={!ask || ask.reason.trim().length < 3 || ask.to < ask.from} onClick={sendLeave}>Send request</Button></>}>
        {ask && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="From" htmlFor="l-from"><Input id="l-from" type="date" min={today()} value={ask.from} onChange={(e) => setAsk({ ...ask, from: e.target.value, to: ask.to < e.target.value ? e.target.value : ask.to })} /></Field>
            <Field label="To" htmlFor="l-to"><Input id="l-to" type="date" min={ask.from} value={ask.to} onChange={(e) => setAsk({ ...ask, to: e.target.value })} /></Field>
            <div className="sm:col-span-2"><Field label="Reason" htmlFor="l-why"><Input id="l-why" maxLength={200} value={ask.reason} onChange={(e) => setAsk({ ...ask, reason: e.target.value })} /></Field></div>
          </div>
        )}
      </Dialog>
    </div>
  );
}
