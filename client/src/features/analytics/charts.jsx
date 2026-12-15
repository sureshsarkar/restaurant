import { useState } from 'react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Table2, BarChart3 } from 'lucide-react';
import { money } from '@/utils/customerFormat';
import { Card } from '@/components/ui/card';
import { compactMoney, periodLabel } from './common';

/** A card around a chart with a title, an optional legend and a "table" switch (the same numbers as text, for screen readers and printing). */
export function ChartCard({ title, subtitle, legend, table, children, className = '' }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Card className={`viz p-4 ${className}`}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div><h3 className="font-semibold">{title}</h3>{subtitle && <p className="text-xs text-neutral-500">{subtitle}</p>}</div>
        <div className="flex items-center gap-3">
          {legend && <ul className="flex gap-3 text-xs" aria-label="Legend">{legend.map((l) => <li key={l.label} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: l.color }} aria-hidden />{l.label}</li>)}</ul>}
          {table && <button type="button" onClick={() => setAsTable(!asTable)} className="flex items-center gap-1 rounded-md px-1.5 py-1 text-xs text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800" aria-pressed={asTable} title={asTable ? 'Show the chart' : 'Show as a table'}>{asTable ? <BarChart3 className="h-3.5 w-3.5" aria-hidden /> : <Table2 className="h-3.5 w-3.5" aria-hidden />}{asTable ? 'Chart' : 'Table'}</button>}
        </div>
      </div>
      {asTable && table ? (
        <div className="max-h-64 overflow-auto"><table className="w-full text-sm"><thead><tr className="text-left text-xs text-neutral-500">{table.columns.map((c, i) => <th key={c} className={`pb-1 ${i ? 'text-right' : ''}`}>{c}</th>)}</tr></thead><tbody>{table.rows.map((r, i) => <tr key={i} className="border-t dark:border-neutral-800">{r.map((v, j) => <td key={j} className={`py-1 ${j ? 'text-right tabular-nums' : ''}`}>{v}</td>)}</tr>)}</tbody></table></div>
      ) : children}
    </Card>
  );
}

function Tip({ active, payload, label, format = money, labelFmt }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border bg-white px-3 py-2 text-xs shadow-lg dark:border-neutral-700 dark:bg-neutral-900">
      <p className="mb-1 font-medium">{labelFmt ? labelFmt(label) : label}</p>
      {payload.map((p) => <p key={p.dataKey} className="flex items-center gap-2"><span className="h-2 w-2 rounded-sm" style={{ background: p.color || p.fill }} aria-hidden /><span className="text-neutral-500">{p.name}</span><span className="ml-auto pl-3 font-medium tabular-nums">{format(p.value, p.dataKey)}</span></p>)}
    </div>
  );
}

const axis = { fontSize: 11, fill: 'var(--viz-axis)' };

/** Columns over time or hour. `series` = [{ key, name, color }]. Two series sit side by side. */
export function Columns({ data, series, xKey = 'label', height = 240, money: isMoney = true, format, labelFmt }) {
  const fmt = format || ((v) => (isMoney ? money(v) : String(v)));
  return (
    <div role="img" aria-label={`Chart: ${series.map((s) => s.name).join(' and ')}`} style={{ height }}>
      <ResponsiveContainer width="100%" height="100%">
        <BarChart data={data} margin={{ top: 6, right: 4, left: 0, bottom: 0 }} barGap={2} barCategoryGap="22%">
          <CartesianGrid vertical={false} stroke="var(--viz-grid)" strokeDasharray="3 3" />
          <XAxis dataKey={xKey} tick={axis} tickLine={false} axisLine={{ stroke: 'var(--viz-grid)' }} interval="preserveStartEnd" minTickGap={18} />
          <YAxis tick={axis} tickLine={false} axisLine={false} width={52} tickFormatter={isMoney ? compactMoney : undefined} allowDecimals={false} />
          <Tooltip cursor={{ fill: 'var(--viz-grid)', opacity: 0.35 }} content={<Tip format={fmt} labelFmt={labelFmt} />} />
          {series.map((s) => <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} radius={[4, 4, 0, 0]} maxBarSize={26} isAnimationActive={false} />)}
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

/** Ranked horizontal bars with the name and value written on the row (no legend needed). */
export function RankedBars({ rows, valueKey, labelKey, color = 'var(--viz-1)', format = money, sub, empty = 'Nothing yet for this period.' }) {
  if (!rows.length) return <p className="py-8 text-center text-sm text-neutral-500">{empty}</p>;
  const max = Math.max(...rows.map((r) => r[valueKey]), 1);
  return (
    <ul className="space-y-2.5">
      {rows.map((r) => (
        <li key={r[labelKey]} className="text-sm">
          <div className="flex items-baseline justify-between gap-3"><span className="truncate">{r[labelKey]}{sub && <span className="ml-2 text-xs text-neutral-500">{sub(r)}</span>}</span><span className="shrink-0 font-medium tabular-nums">{format(r[valueKey])}</span></div>
          <div className="mt-1 h-2 rounded-full bg-neutral-100 dark:bg-neutral-800"><div className="h-2 rounded-r-full rounded-l-full" style={{ width: `${Math.max(2, (r[valueKey] / max) * 100)}%`, background: color }} /></div>
        </li>
      ))}
    </ul>
  );
}

export { periodLabel };
