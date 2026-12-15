import { useCallback, useEffect, useState } from 'react';
import { useBranch } from '@/features/branch/BranchContext';
import { errorMessage } from '@/utils/errors';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/input';
import { addDays, today } from '@/components/ui/tabs';

/** Loads something from the API; `data` is null while loading. Reloads when `deps` change. */
export function useApi(fn, deps, { every } = {}) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(async (quiet) => { try { const d = await fn(); setData(d); setError(null); } catch (e) { if (!quiet) setError(errorMessage(e)); } }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setData(null); setError(null); load(); }, [load]);
  useEffect(() => { if (!every) return undefined; const t = setInterval(() => load(true), every); return () => clearInterval(t); }, [every, load]);
  return { data, error, reload: () => load() };
}

const month = () => today().slice(0, 8) + '01';
export const PRESETS = [
  ['today', 'Today', () => [today(), today()]],
  ['7d', 'Last 7 days', () => [addDays(today(), -6), today()]],
  ['30d', 'Last 30 days', () => [addDays(today(), -29), today()]],
  ['month', 'This month', () => [month(), today()]],
  ['year', 'This year', () => [`${today().slice(0, 4)}-01-01`, today()]],
];

/** Date range: quick presets plus two date boxes. `value` = { from, to }. */
export function DateRange({ value, onChange }) {
  const active = PRESETS.find(([, , f]) => { const [a, b] = f(); return a === value.from && b === value.to; })?.[0];
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex flex-wrap gap-1" role="group" aria-label="Quick periods">
        {PRESETS.map(([k, label, f]) => <Button key={k} size="sm" variant={active === k ? 'default' : 'outline'} aria-pressed={active === k} onClick={() => { const [from, to] = f(); onChange({ from, to }); }}>{label}</Button>)}
      </div>
      <Input aria-label="From" type="date" className="w-40" max={value.to} value={value.from} onChange={(e) => e.target.value && onChange({ ...value, from: e.target.value })} />
      <span className="text-sm text-neutral-500">to</span>
      <Input aria-label="To" type="date" className="w-40" min={value.from} max={today()} value={value.to} onChange={(e) => e.target.value && onChange({ ...value, to: e.target.value })} />
    </div>
  );
}

/** "All branches" plus each branch; hidden when there is only one. */
export function BranchPicker({ value, onChange, includeAll = true }) {
  const { activeBranches = [] } = useBranch();
  if (activeBranches.length < 2) return null;
  return (
    <Select aria-label="Branch" className="w-44" value={value} onChange={(e) => onChange(e.target.value)}>
      {includeAll && <option value="all">All branches</option>}
      {activeBranches.map((b) => <option key={b._id} value={b._id}>{b.name}</option>)}
    </Select>
  );
}

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 2026-12-05 -> "5 Dec"; 2026-12 -> "Dec 2026"; 2026 -> "2026". */
export function periodLabel(key, long = false) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(key)) { const [y, m, d] = key.split('-').map(Number); return long ? `${d} ${MON[m - 1]} ${y}` : `${d} ${MON[m - 1]}`; }
  if (/^\d{4}-\d{2}$/.test(key)) { const [y, m] = key.split('-').map(Number); return `${MON[m - 1]} ${long ? y : String(y).slice(2)}`; }
  return key;
}

/** Short rupee amounts for chart axes: 1.2k, 3.4L, 1.1Cr (paise in). */
export function compactMoney(paise) {
  const r = Math.abs(paise) / 100; const s = paise < 0 ? '-' : '';
  const f = (n, u) => `${s}₹${(n % 1 === 0 ? n : n.toFixed(1))}${u}`;
  if (r >= 1e7) return f(r / 1e7, 'Cr'); if (r >= 1e5) return f(r / 1e5, 'L'); if (r >= 1e3) return f(r / 1e3, 'k'); return `${s}₹${Math.round(r)}`;
}
