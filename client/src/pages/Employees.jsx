import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { CalendarDays, Check, Plus, Trash2, Users, Wallet, X } from 'lucide-react';
import { employeesApi, tablesApi } from '@/services/api';
import { useBranch } from '@/features/branch/BranchContext';
import { errorMessage } from '@/utils/errors';
import { money } from '@/utils/customerFormat';
import { paiseToRupees, rupeesToPaise } from '@/utils/money';
import { Button } from '@/components/ui/button';
import { Badge, Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Field, Input, Select } from '@/components/ui/input';
import { Tabs, addDays, fmtDate, fmtDateTime, fmtTime, today } from '@/components/ui/tabs';

const ROLE = { owner: 'Owner', manager: 'Manager', kitchen: 'Kitchen', waiter: 'Waiter', cashier: 'Cashier' };
const ATT = { present: ['green', 'Present'], absent: ['red', 'Absent'], half_day: ['brand', 'Half day'], leave: ['neutral', 'On leave'] };
const LEAVE_TONE = { pending: 'brand', approved: 'green', rejected: 'red' };
const thisMonth = () => today().slice(0, 7);
const hhmm = (d) => (d ? new Date(d).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');

function useLoad(fn, deps) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async () => { try { setData(await fn()); setError(null); } catch (e) { setError(errorMessage(e)); } }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setData(null); load(); }, [load]);
  return { data, error, reload: load };
}
const Loading = () => <div className="space-y-2">{[1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-12 w-full" />)}</div>;

// ---------------------------------------------------------------------------------------------
function EmployeeDialog({ userId, branchId, onClose, onSaved }) {
  const { data, error, reload } = useLoad(() => (userId ? employeesApi.detail(userId) : null), [userId]);
  const [tables, setTables] = useState(null);
  const [f, setF] = useState(null);
  const [mine, setMine] = useState([]);
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (userId) tablesApi.list(branchId).then(setTables).catch(() => setTables([])); }, [userId, branchId]);
  useEffect(() => { if (data) { setF({ employeeCode: data.profile.employeeCode || '', designation: data.profile.designation || '', salary: data.profile.salary ? paiseToRupees(data.profile.salary) : '' }); setMine(data.tables.map((t) => t._id)); } }, [data]);
  if (!userId) return null;
  const save = async () => {
    setBusy(true);
    try {
      await employeesApi.updateProfile(userId, { employeeCode: f.employeeCode.trim() || undefined, designation: f.designation.trim() || undefined, salary: f.salary === '' ? 0 : rupeesToPaise(f.salary) });
      if (data.user.role === 'waiter') await employeesApi.setTables(userId, mine);
      toast.success('Saved'); onSaved(); reload();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const togg = (id) => setMine((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
  return (
    <Dialog open wide onClose={onClose} title={data ? `${data.user.name} · ${ROLE[data.user.role]}` : 'Employee'} footer={<><Button variant="outline" onClick={onClose}>Close</Button><Button loading={busy} disabled={!f} onClick={save}>Save changes</Button></>}>
      {error ? <ErrorState message={error} onRetry={reload} /> : !data || !f ? <Loading /> : (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Employee code" htmlFor="e-code"><Input id="e-code" value={f.employeeCode} maxLength={20} onChange={(e) => setF({ ...f, employeeCode: e.target.value })} /></Field>
            <Field label="Designation" htmlFor="e-des"><Input id="e-des" value={f.designation} maxLength={60} onChange={(e) => setF({ ...f, designation: e.target.value })} /></Field>
            <Field label="Monthly salary (₹)" htmlFor="e-sal"><Input id="e-sal" inputMode="decimal" value={f.salary} onChange={(e) => setF({ ...f, salary: e.target.value })} /></Field>
          </div>
          {data.user.role === 'waiter' && (
            <div>
              <p className="mb-2 text-sm font-medium">Tables this waiter looks after</p>
              {!tables ? <Skeleton className="h-8 w-full" /> : <div className="flex flex-wrap gap-2">{tables.filter((t) => t.isActive !== false).map((t) => <button key={t._id} type="button" aria-pressed={mine.includes(t._id)} onClick={() => togg(t._id)} className={`rounded-full border px-3 py-1 text-sm ${mine.includes(t._id) ? 'border-brand-500 bg-brand-500/10 text-brand-700' : 'border-neutral-300 dark:border-neutral-700'}`}>{t.label || `Table ${t.number}`}</button>)}</div>}
            </div>
          )}
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <p className="mb-2 text-sm font-medium">Attendance this month</p>
              {data.attendance.length === 0 ? <p className="text-sm text-neutral-500">Nothing recorded yet.</p> : <ul className="max-h-48 divide-y overflow-auto text-sm dark:divide-neutral-800">{data.attendance.map((a) => <li key={a._id} className="flex items-center justify-between py-1.5"><span>{fmtDate(a.date)}</span><span className="flex items-center gap-2 text-neutral-500">{a.checkIn && `${fmtTime(a.checkIn)}–${a.checkOut ? fmtTime(a.checkOut) : '…'}`}<Badge tone={ATT[a.status][0]}>{ATT[a.status][1]}</Badge></span></li>)}</ul>}
            </div>
            <div>
              <p className="mb-2 text-sm font-medium">Salary paid</p>
              {data.salaryRecords.length === 0 ? <p className="text-sm text-neutral-500">No salary recorded yet.</p> : <ul className="max-h-48 divide-y overflow-auto text-sm dark:divide-neutral-800">{data.salaryRecords.map((s) => <li key={s.month} className="flex justify-between py-1.5"><span>{s.month}</span><span className="tabular-nums">{money(s.amount)} <span className="text-neutral-500">· {fmtDate(s.paidOn)}</span></span></li>)}</ul>}
            </div>
          </div>
          <div>
            <p className="mb-2 text-sm font-medium">Recent activity</p>
            {data.activity.length === 0 ? <p className="text-sm text-neutral-500">No activity yet.</p> : <ul className="max-h-40 divide-y overflow-auto text-sm dark:divide-neutral-800">{data.activity.map((a, i) => <li key={i} className="flex justify-between py-1.5"><span className="font-mono text-xs">{a.action}</span><span className="text-neutral-500">{fmtDateTime(a.createdAt)}</span></li>)}</ul>}
          </div>
        </div>
      )}
    </Dialog>
  );
}

function TeamTab({ branchId }) {
  const { data, error, reload } = useLoad(() => employeesApi.list(branchId), [branchId]);
  const [open, setOpen] = useState(null);
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <Loading />;
  if (!data.rows.length) return <EmptyState icon={Users} title="No staff in this branch" description="Create staff accounts under Staff accounts; they appear here automatically." />;
  return (
    <>
      <Card className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead><tr className="border-b text-left text-xs text-neutral-500 dark:border-neutral-800"><th className="p-3">Name</th><th className="p-3">Role</th><th className="p-3">Code</th><th className="p-3">Today</th><th className="p-3">Tables</th><th className="p-3 text-right">Salary</th><th className="p-3" /></tr></thead>
          <tbody>{data.rows.map((r) => (
            <tr key={r.user._id} className="border-b last:border-0 dark:border-neutral-800">
              <td className="p-3 font-medium">{r.user.name}{!r.user.isActive && <Badge tone="red" className="ml-2">Inactive</Badge>}</td>
              <td className="p-3">{ROLE[r.user.role]}</td>
              <td className="p-3 text-neutral-500">{r.profile?.employeeCode || '—'}</td>
              <td className="p-3">{r.today ? <Badge tone={ATT[r.today.status][0]}>{ATT[r.today.status][1]}{r.today.checkIn && ` ${fmtTime(r.today.checkIn)}`}</Badge> : <span className="text-neutral-400">Not in</span>}</td>
              <td className="p-3 text-neutral-500">{r.tables.length ? r.tables.join(', ') : '—'}</td>
              <td className="p-3 text-right tabular-nums">{r.profile?.salary ? money(r.profile.salary) : '—'}</td>
              <td className="p-3 text-right"><Button size="sm" variant="outline" onClick={() => setOpen(r.user._id)}>Open</Button></td>
            </tr>))}</tbody>
        </table>
      </Card>
      <EmployeeDialog userId={open} branchId={branchId} onClose={() => setOpen(null)} onSaved={reload} />
    </>
  );
}

// ---------------------------------------------------------------------------------------------
function AttendanceTab({ branchId }) {
  const [date, setDate] = useState(today());
  const roster = useLoad(() => employeesApi.list(branchId), [branchId]);
  const days = useLoad(() => employeesApi.attendance({ branch: branchId, from: date, to: date }), [branchId, date]);
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState(false);
  const byUser = new Map((days.data || []).map((a) => [a.employee._id, a]));
  const save = async () => {
    setBusy(true);
    try {
      await employeesApi.mark({ userId: edit.user._id, date, status: edit.status, ...(edit.status === 'present' || edit.status === 'half_day' ? { checkIn: edit.checkIn || undefined, checkOut: edit.checkOut || undefined } : {}), note: edit.note || undefined });
      toast.success('Attendance saved'); setEdit(null); days.reload(); roster.reload();
    } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2"><Button size="icon" variant="outline" aria-label="Previous day" onClick={() => setDate(addDays(date, -1))}>‹</Button><Input aria-label="Date" type="date" className="w-44" max={today()} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /><Button size="icon" variant="outline" aria-label="Next day" disabled={date >= today()} onClick={() => setDate(addDays(date, 1))}>›</Button></div>
      {roster.error || days.error ? <ErrorState message={roster.error || days.error} onRetry={() => { roster.reload(); days.reload(); }} /> : !roster.data || !days.data ? <Loading /> : (
        <Card><ul className="divide-y dark:divide-neutral-800">{roster.data.rows.map((r) => {
          const a = byUser.get(r.user._id);
          return (
            <li key={r.user._id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
              <span className="min-w-[10rem] flex-1 font-medium">{r.user.name} <span className="font-normal text-neutral-500">· {ROLE[r.user.role]}</span></span>
              {a ? <><Badge tone={ATT[a.status][0]}>{ATT[a.status][1]}</Badge><span className="text-neutral-500">{a.checkIn ? `${fmtTime(a.checkIn)} – ${a.checkOut ? fmtTime(a.checkOut) : 'still in'}` : ''}{a.workedMin != null && ` · ${Math.floor(a.workedMin / 60)}h ${a.workedMin % 60}m`}</span></> : <span className="text-neutral-400">No record</span>}
              <Button size="sm" variant="outline" onClick={() => setEdit({ user: r.user, status: a?.status || 'present', checkIn: hhmm(a?.checkIn), checkOut: hhmm(a?.checkOut), note: a?.note || '' })}>{a ? 'Edit' : 'Mark'}</Button>
            </li>);
        })}</ul></Card>
      )}
      <Dialog open={!!edit} onClose={() => setEdit(null)} title={edit ? `${edit.user.name} · ${fmtDate(date)}` : ''} footer={<><Button variant="outline" onClick={() => setEdit(null)}>Cancel</Button><Button loading={busy} onClick={save}>Save</Button></>}>
        {edit && (
          <div className="space-y-3">
            <Field label="Status" htmlFor="a-status"><Select id="a-status" value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value })}>{Object.entries(ATT).map(([k, [, l]]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
            {(edit.status === 'present' || edit.status === 'half_day') && <div className="grid grid-cols-2 gap-3"><Field label="In" htmlFor="a-in"><Input id="a-in" type="time" value={edit.checkIn} onChange={(e) => setEdit({ ...edit, checkIn: e.target.value })} /></Field><Field label="Out" htmlFor="a-out"><Input id="a-out" type="time" value={edit.checkOut} onChange={(e) => setEdit({ ...edit, checkOut: e.target.value })} /></Field></div>}
            <Field label="Note" htmlFor="a-note"><Input id="a-note" maxLength={200} value={edit.note} onChange={(e) => setEdit({ ...edit, note: e.target.value })} /></Field>
          </div>
        )}
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
const mondayOf = (day) => { const d = new Date(`${day}T00:00:00`); d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); return d.toLocaleDateString('en-CA'); };

function ShiftsTab({ branchId }) {
  const [week, setWeek] = useState(mondayOf(today()));
  const to = addDays(week, 6);
  const roster = useLoad(() => employeesApi.list(branchId), [branchId]);
  const shifts = useLoad(() => employeesApi.shifts({ branch: branchId, from: week, to }), [branchId, week]);
  const [adding, setAdding] = useState(null);
  const [busy, setBusy] = useState(false);
  const dayList = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const add = async () => {
    setBusy(true);
    try { await employeesApi.addShift(adding); toast.success('Shift added'); setAdding(null); shifts.reload(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  const remove = async (id) => { try { await employeesApi.removeShift(id); shifts.reload(); } catch (e) { toast.error(errorMessage(e)); } };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="icon" variant="outline" aria-label="Previous week" onClick={() => setWeek(addDays(week, -7))}>‹</Button>
        <span className="text-sm font-medium">{fmtDate(week)} – {fmtDate(to)}</span>
        <Button size="icon" variant="outline" aria-label="Next week" onClick={() => setWeek(addDays(week, 7))}>›</Button>
        <Button className="ml-auto" onClick={() => roster.data && setAdding({ userId: roster.data.rows[0]?.user._id, date: today() > week && today() <= to ? today() : week, startTime: '10:00', endTime: '18:00' })}><Plus className="h-4 w-4" /> Add shift</Button>
      </div>
      {shifts.error ? <ErrorState message={shifts.error} onRetry={shifts.reload} /> : !shifts.data ? <Loading /> : (
        <div className="grid gap-3 md:grid-cols-7">{dayList.map((d) => {
          const list = shifts.data.filter((s) => s.date === d);
          return (
            <Card key={d} className={`p-2 ${d === today() ? 'ring-2 ring-brand-500/60' : ''}`}>
              <p className="mb-2 text-xs font-semibold text-neutral-500">{new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</p>
              {list.length === 0 ? <p className="text-xs text-neutral-400">No shifts</p> : <ul className="space-y-1">{list.map((s) => <li key={s._id} className="group flex items-start justify-between gap-1 rounded-md bg-neutral-100 p-1.5 text-xs dark:bg-neutral-800"><span><b>{s.name}</b><br />{s.startTime}–{s.endTime}</span><button type="button" aria-label={`Remove shift of ${s.name}`} className="opacity-60 hover:opacity-100" onClick={() => remove(s._id)}><Trash2 className="h-3.5 w-3.5" /></button></li>)}</ul>}
            </Card>);
        })}</div>
      )}
      <Dialog open={!!adding} onClose={() => setAdding(null)} title="Add a shift" footer={<><Button variant="outline" onClick={() => setAdding(null)}>Cancel</Button><Button loading={busy} onClick={add}>Add</Button></>}>
        {adding && roster.data && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2"><Field label="Staff member" htmlFor="sh-u"><Select id="sh-u" value={adding.userId} onChange={(e) => setAdding({ ...adding, userId: e.target.value })}>{roster.data.rows.map((r) => <option key={r.user._id} value={r.user._id}>{r.user.name} ({ROLE[r.user.role]})</option>)}</Select></Field></div>
            <div className="sm:col-span-2"><Field label="Date" htmlFor="sh-d"><Input id="sh-d" type="date" value={adding.date} onChange={(e) => setAdding({ ...adding, date: e.target.value })} /></Field></div>
            <Field label="Starts" htmlFor="sh-s"><Input id="sh-s" type="time" value={adding.startTime} onChange={(e) => setAdding({ ...adding, startTime: e.target.value })} /></Field>
            <Field label="Ends" htmlFor="sh-e"><Input id="sh-e" type="time" value={adding.endTime} onChange={(e) => setAdding({ ...adding, endTime: e.target.value })} /></Field>
          </div>
        )}
      </Dialog>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
function LeaveTab({ branchId }) {
  const [status, setStatus] = useState('pending');
  const { data, error, reload } = useLoad(() => employeesApi.leaves({ branch: branchId, status: status || undefined }), [branchId, status]);
  const [busy, setBusy] = useState(null);
  const decide = async (l, s) => {
    setBusy(l._id);
    try { await employeesApi.decideLeave({ userId: l.user._id, leaveId: l._id, status: s }); toast.success(s === 'approved' ? 'Leave approved' : 'Leave rejected'); reload(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(null); }
  };
  return (
    <div className="space-y-4">
      <Select aria-label="Status" className="w-44" value={status} onChange={(e) => setStatus(e.target.value)}><option value="pending">Waiting for a decision</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="">All</option></Select>
      {error ? <ErrorState message={error} onRetry={reload} /> : !data ? <Loading /> : data.length === 0 ? <EmptyState icon={CalendarDays} title="No leave requests" /> : (
        <div className="space-y-2">{data.map((l) => (
          <Card key={l._id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
            <div className="min-w-0 flex-1"><p className="font-semibold">{l.user.name} <Badge tone={LEAVE_TONE[l.status]} className="ml-1 capitalize">{l.status}</Badge></p><p className="text-neutral-500">{fmtDate(l.from)}{l.to !== l.from && ` – ${fmtDate(l.to)}`} · {l.days} day{l.days > 1 ? 's' : ''} · {l.reason}</p></div>
            {l.status === 'pending' && <><Button size="sm" loading={busy === l._id} onClick={() => decide(l, 'approved')}><Check className="h-3.5 w-3.5" /> Approve</Button><Button size="sm" variant="outline" disabled={busy === l._id} onClick={() => decide(l, 'rejected')}><X className="h-3.5 w-3.5" /> Reject</Button></>}
          </Card>))}</div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
function PayrollTab({ branchId }) {
  const [month, setMonth] = useState(thisMonth());
  const { data, error, reload } = useLoad(() => employeesApi.payroll({ branch: branchId, month }), [branchId, month]);
  const [pay, setPay] = useState(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try { await employeesApi.paySalary({ userId: pay.user._id, month, amount: rupeesToPaise(pay.amount), note: pay.note || undefined }); toast.success('Salary recorded and booked as an expense'); setPay(null); reload(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2"><Input aria-label="Month" type="month" className="w-44" max={thisMonth()} value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />{data && <span className="ml-auto text-sm text-neutral-500">Payable {money(data.totals.payable)} · paid {money(data.totals.paid)}</span>}</div>
      {error ? <ErrorState message={error} onRetry={reload} /> : !data ? <Loading /> : data.rows.length === 0 ? <EmptyState icon={Wallet} title="No staff" /> : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead><tr className="border-b text-left text-xs text-neutral-500 dark:border-neutral-800"><th className="p-3">Name</th><th className="p-3 text-right">Salary</th><th className="p-3 text-right">Present</th><th className="p-3 text-right">Half</th><th className="p-3 text-right">Leave</th><th className="p-3 text-right">Absent</th><th className="p-3 text-right">Payable</th><th className="p-3" /></tr></thead>
            <tbody>{data.rows.map((r) => (
              <tr key={r.user._id} className="border-b last:border-0 dark:border-neutral-800">
                <td className="p-3 font-medium">{r.user.name}<span className="font-normal text-neutral-500"> · {ROLE[r.user.role]}</span></td>
                <td className="p-3 text-right tabular-nums">{money(r.salary)}</td><td className="p-3 text-right">{r.present}</td><td className="p-3 text-right">{r.halfDays}</td><td className="p-3 text-right">{r.leave}</td><td className="p-3 text-right">{r.absent}</td>
                <td className="p-3 text-right font-semibold tabular-nums">{money(r.payable)}</td>
                <td className="p-3 text-right">{r.paid ? <Badge tone="green">Paid {money(r.paid.amount)}</Badge> : <Button size="sm" disabled={!r.salary} onClick={() => setPay({ user: r.user, amount: paiseToRupees(r.payable), note: '' })}>Pay</Button>}</td>
              </tr>))}</tbody>
          </table>
        </Card>
      )}
      <p className="text-xs text-neutral-500">Pay = monthly salary less a day’s share for every recorded absence (half for a half day). Days with no attendance record count as worked, so mark absences before paying.</p>
      <Dialog open={!!pay} onClose={() => setPay(null)} title={pay ? `Pay ${pay.user.name} · ${month}` : ''} footer={<><Button variant="outline" onClick={() => setPay(null)}>Cancel</Button><Button loading={busy} disabled={!(Number(pay?.amount) > 0)} onClick={run}>Record payment</Button></>}>
        {pay && <div className="space-y-3"><Field label="Amount (₹)" htmlFor="p-amt"><Input id="p-amt" inputMode="decimal" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} /></Field><Field label="Note" htmlFor="p-note"><Input id="p-note" maxLength={200} value={pay.note} onChange={(e) => setPay({ ...pay, note: e.target.value })} placeholder="Bank transfer, cash…" /></Field><p className="text-xs text-neutral-500">One salary can be recorded per person per month. It is also added to your expenses.</p></div>}
      </Dialog>
    </div>
  );
}

function PerformanceTab({ branchId }) {
  const [from, setFrom] = useState(addDays(today(), -6));
  const [to, setTo] = useState(today());
  const { data, error, reload } = useLoad(() => employeesApi.performance({ branch: branchId, from, to }), [branchId, from, to]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2"><Input aria-label="From" type="date" className="w-44" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /><span>to</span><Input aria-label="To" type="date" className="w-44" value={to} min={from} max={today()} onChange={(e) => e.target.value && setTo(e.target.value)} /></div>
      {error ? <ErrorState message={error} onRetry={reload} /> : !data ? <Loading /> : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead><tr className="border-b text-left text-xs text-neutral-500 dark:border-neutral-800"><th className="p-3">Name</th><th className="p-3 text-right">Orders taken</th><th className="p-3 text-right">Sales taken</th><th className="p-3 text-right">Served</th><th className="p-3 text-right">Avg serve time</th><th className="p-3 text-right">Payments</th><th className="p-3 text-right">Collected</th><th className="p-3 text-right">Days in</th></tr></thead>
            <tbody>{data.map((p) => (
              <tr key={p.user._id} className="border-b last:border-0 dark:border-neutral-800">
                <td className="p-3 font-medium">{p.user.name}<span className="font-normal text-neutral-500"> · {ROLE[p.user.role]}</span></td>
                <td className="p-3 text-right">{p.ordersTaken || '—'}</td><td className="p-3 text-right tabular-nums">{p.salesTaken ? money(p.salesTaken) : '—'}</td>
                <td className="p-3 text-right">{p.ordersServed || '—'}</td><td className="p-3 text-right">{p.avgServeMin != null ? `${p.avgServeMin} min` : '—'}</td>
                <td className="p-3 text-right">{p.paymentsTaken || '—'}</td><td className="p-3 text-right tabular-nums">{p.amountCollected ? money(p.amountCollected) : '—'}</td><td className="p-3 text-right">{p.daysPresent}</td>
              </tr>))}</tbody>
          </table>
        </Card>
      )}
      <p className="text-xs text-neutral-500">“Avg serve time” is how long ready food waited before this person marked it served.</p>
    </div>
  );
}

// ---------------------------------------------------------------------------------------------
export default function Employees() {
  const { branch } = useBranch();
  const [tab, setTab] = useState('team');
  const pending = useLoad(() => (branch ? employeesApi.leaves({ branch: branch._id, status: 'pending' }).then((l) => l.length) : 0), [branch?._id, tab]);
  if (!branch) return <EmptyState icon={Users} title="Choose a branch" />;
  return (
    <div className="space-y-5">
      <div><h1 className="text-2xl font-bold">Employees</h1><p className="text-sm text-neutral-500">Attendance, shifts, leave and salary for {branch.name}.</p></div>
      <Tabs value={tab} onChange={setTab} tabs={[['team', 'Team'], ['attendance', 'Attendance'], ['shifts', 'Shifts'], ['leave', 'Leave', pending.data], ['payroll', 'Payroll'], ['performance', 'Performance']]} />
      {tab === 'team' && <TeamTab branchId={branch._id} />}
      {tab === 'attendance' && <AttendanceTab branchId={branch._id} />}
      {tab === 'shifts' && <ShiftsTab branchId={branch._id} />}
      {tab === 'leave' && <LeaveTab branchId={branch._id} />}
      {tab === 'payroll' && <PayrollTab branchId={branch._id} />}
      {tab === 'performance' && <PerformanceTab branchId={branch._id} />}
    </div>
  );
}
