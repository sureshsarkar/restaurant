import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownRight, ArrowUpRight, Download, RefreshCw } from 'lucide-react';
import { analyticsApi } from '@/services/api';
import { money } from '@/utils/customerFormat';
import { Button } from '@/components/ui/button';
import { Card, ErrorState, Skeleton } from '@/components/ui/card';
import { Select } from '@/components/ui/input';
import { today } from '@/components/ui/tabs';
import { BranchPicker, DateRange, periodLabel, useApi } from '@/features/analytics/common';
import { ChartCard, Columns, RankedBars } from '@/features/analytics/charts';

const GRANS = [['day', 'Daily'], ['week', 'Weekly'], ['month', 'Monthly'], ['year', 'Yearly']];
const PAY_LABEL = { upi: 'UPI', cash: 'Cash', card: 'Card', netbanking: 'Net banking', wallet: 'Wallet', gpay: 'Google Pay', phonepe: 'PhonePe', paytm: 'Paytm', debit_card: 'Debit card', credit_card: 'Credit card', pay_at_counter: 'Pay at counter', pay_after_dining: 'Pay after dining', razorpay: 'Online', other: 'Other' };

function Delta({ now, before }) {
  if (!before) return <span className="text-xs text-neutral-500">No earlier period to compare</span>;
  const pct = ((now - before) / before) * 100;
  const up = pct >= 0;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return <span className="flex items-center gap-0.5 text-xs text-neutral-600 dark:text-neutral-400"><Icon className="h-3.5 w-3.5" aria-hidden />{up ? 'Up' : 'Down'} {Math.abs(pct).toFixed(0)}% vs the period before</span>;
}

function Stat({ label, value, children, big }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium text-neutral-500">{label}</p>
      <p className={`mt-1 font-bold tabular-nums ${big ? 'text-2xl' : 'text-xl'}`}>{value}</p>
      {children && <div className="mt-1">{children}</div>}
    </Card>
  );
}

const Loading = ({ h = 'h-64' }) => <Skeleton className={`${h} w-full`} />;
function Panel({ state, children, h }) {
  if (state.error) return <ErrorState message={state.error} onRetry={state.reload} />;
  if (!state.data) return <Loading h={h} />;
  return children(state.data);
}

export default function Dashboard() {
  const [range, setRange] = useState({ from: today(), to: today() });
  const [branch, setBranch] = useState('all');
  const [gran, setGran] = useState('');
  const p = useMemo(() => ({ ...range, branch }), [range, branch]);
  const every = range.to === today() ? 60_000 : undefined; // keep "today" fresh
  const ov = useApi(() => analyticsApi.overview(p), [p], { every });
  const sales = useApi(() => analyticsApi.sales({ ...p, granularity: gran || undefined }), [p, gran], { every });
  const rve = useApi(() => analyticsApi.revenueVsExpenses({ ...p, granularity: gran || undefined }), [p, gran], { every });
  const cats = useApi(() => analyticsApi.breakdown('categories', p), [p]);
  const items = useApi(() => analyticsApi.breakdown('items', { ...p, limit: 8 }), [p]);
  const pays = useApi(() => analyticsApi.breakdown('payments', p), [p]);
  const hours = useApi(() => analyticsApi.breakdown('hours', p), [p]);
  const tbls = useApi(() => analyticsApi.breakdown('tables', p), [p]);
  const cmp = useApi(() => analyticsApi.branches(p), [p]);
  const multi = (ov.data?.branches?.length || 0) > 1;
  const reload = () => [ov, sales, rve, cats, items, pays, hours, tbls, cmp].forEach((s) => s.reload());
  const isToday = range.from === range.to && range.to === today();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-bold">Dashboard</h1><p className="text-sm text-neutral-500">{ov.data ? `${ov.data.branches.length > 1 ? `All ${ov.data.branches.length} branches` : ov.data.branches[0].name} · ${periodLabel(ov.data.range.from, true)}${ov.data.range.from === ov.data.range.to ? '' : ` to ${periodLabel(ov.data.range.to, true)}`}` : 'Loading…'}</p></div>
        <div className="flex gap-2"><Button variant="outline" size="sm" onClick={reload}><RefreshCw className="h-4 w-4" /> Refresh</Button><Button asChild variant="outline" size="sm"><Link to="/admin/reports"><Download className="h-4 w-4" /> Reports & exports</Link></Button></div>
      </div>
      <div className="flex flex-wrap items-center gap-3"><DateRange value={range} onChange={setRange} /><BranchPicker value={branch} onChange={setBranch} /></div>

      {ov.error ? <ErrorState message={ov.error} onRetry={ov.reload} /> : !ov.data ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-24" />)}</div>
      ) : (() => {
        const d = ov.data;
        return (
          <>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat big label={isToday ? "Today's revenue (net sales)" : 'Revenue (net sales)'} value={money(d.sales.netSales)}><Delta now={d.sales.netSales} before={d.previous.netSales} /></Stat>
              <Stat big label="Estimated profit" value={money(d.profit)}><span className="text-xs text-neutral-500">Net revenue {money(d.sales.netRevenue)} − expenses {money(d.expenses.total)}</span></Stat>
              <Stat big label="Total orders" value={d.orders.total}><Delta now={d.orders.total} before={d.previous.orders} /></Stat>
              <Stat big label="Average order value" value={money(d.sales.aov)}><Delta now={d.sales.aov} before={d.previous.aov} /></Stat>
            </div>
            <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
              <Stat label="Completed orders" value={d.orders.completed} />
              <Stat label="Pending orders" value={d.orders.pending} />
              <Stat label="Cancelled orders" value={d.orders.cancelled} />
              <Stat label="Customers served" value={d.customers.served}><span className="text-xs text-neutral-500">{d.customers.new} new · {d.customers.total} in total</span></Stat>
              <Stat label="Active tables" value={d.tables.active}><span className="text-xs text-neutral-500">of {d.tables.total} · {d.tables.reserved} reserved</span></Stat>
              <Stat label="Available tables" value={d.tables.available} />
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <Stat label="Online payments" value={money(d.payments.online)} />
              <Stat label="Cash payments" value={money(d.payments.cash)}>{d.payments.counter > 0 && <span className="text-xs text-neutral-500">+ {money(d.payments.counter)} UPI/card at the counter</span>}</Stat>
              <Stat label="Total expenses" value={money(d.expenses.total)}><Link to="/admin/expenses" className="text-xs text-brand-700 underline dark:text-brand-400">View expenses</Link></Stat>
              <Stat label="Low stock items" value={d.lowStock.low + d.lowStock.out}><span className="text-xs text-neutral-500">{d.lowStock.out} out of stock · {d.lowStock.low} running low</span></Stat>
            </div>
            <p className="text-xs text-neutral-500">Revenue = net sales: what was billed for orders that reached the kitchen, minus refunds. Profit is an estimate on a cash basis (net revenue without GST and tips, less expenses booked in the period).</p>
          </>
        );
      })()}

      <div className="flex items-center gap-2"><label htmlFor="gran" className="text-sm text-neutral-500">Group charts by</label><Select id="gran" className="w-36" value={gran} onChange={(e) => setGran(e.target.value)}><option value="">Automatic</option>{GRANS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Panel state={sales}>{(s) => {
          const rows = s.points.map((x) => ({ ...x, label: periodLabel(x.key) }));
          return <ChartCard title={`${GRANS.find(([k]) => k === s.granularity)?.[1] || ''} sales`} subtitle="Net sales (billed minus refunds)" table={{ columns: ['Period', 'Orders', 'Net sales'], rows: s.points.map((x) => [periodLabel(x.key, true), x.orders, money(x.netSales)]) }}><Columns data={rows} series={[{ key: 'netSales', name: 'Net sales', color: 'var(--viz-1)' }]} labelFmt={(l) => l} /></ChartCard>;
        }}</Panel>
        <Panel state={rve}>{(r) => {
          const rows = r.points.map((x) => ({ ...x, label: periodLabel(x.key) }));
          return <ChartCard title="Revenue vs expenses" subtitle={`Net revenue ${money(r.totals.revenue)} · expenses ${money(r.totals.expenses)} · profit ${money(r.totals.profit)}`} legend={[{ label: 'Revenue', color: 'var(--viz-1)' }, { label: 'Expenses', color: 'var(--viz-2)' }]} table={{ columns: ['Period', 'Revenue', 'Expenses', 'Profit'], rows: r.points.map((x) => [periodLabel(x.key, true), money(x.revenue), money(x.expenses), money(x.profit)]) }}><Columns data={rows} series={[{ key: 'revenue', name: 'Revenue', color: 'var(--viz-1)' }, { key: 'expenses', name: 'Expenses', color: 'var(--viz-2)' }]} /></ChartCard>;
        }}</Panel>
        <Panel state={cats} h="h-56">{(c) => <ChartCard title="Sales by category" subtitle="Item sales before discounts, GST and tips" table={{ columns: ['Category', 'Qty', 'Sales'], rows: c.rows.map((r) => [r.category, r.quantity, money(r.sales)]) }}><RankedBars rows={c.rows} labelKey="category" valueKey="sales" sub={(r) => `${r.quantity} sold`} /></ChartCard>}</Panel>
        <Panel state={items} h="h-56">{(c) => <ChartCard title="Best-selling dishes" subtitle="Top 8 by sales" table={{ columns: ['Dish', 'Qty', 'Sales'], rows: c.rows.map((r) => [r.name, r.quantity, money(r.sales)]) }}><RankedBars rows={c.rows} labelKey="name" valueKey="sales" sub={(r) => `${r.quantity} sold`} /></ChartCard>}</Panel>
        <Panel state={pays} h="h-56">{(c) => { const rows = c.rows.map((r) => ({ ...r, name: PAY_LABEL[r.method] || r.method })); return <ChartCard title="Payment methods" subtitle="Money received, by method" table={{ columns: ['Method', 'Payments', 'Received'], rows: rows.map((r) => [r.name, r.count, money(r.amount)]) }}><RankedBars rows={rows} labelKey="name" valueKey="amount" sub={(r) => `${r.count} payment${r.count === 1 ? '' : 's'}`} /></ChartCard>; }}</Panel>
        <Panel state={hours} h="h-56">{(c) => { const rows = c.rows.map((r) => ({ ...r, label: `${String(r.hour).padStart(2, '0')}` })); const peak = [...c.rows].sort((a, b) => b.orders - a.orders)[0]; return <ChartCard title="Peak business hours" subtitle={peak?.orders ? `Busiest hour: ${String(peak.hour).padStart(2, '0')}:00 (${peak.orders} orders)` : 'Orders by hour of the day'} table={{ columns: ['Hour', 'Orders', 'Net sales'], rows: c.rows.filter((r) => r.orders).map((r) => [`${String(r.hour).padStart(2, '0')}:00`, r.orders, money(r.netSales)]) }}><Columns data={rows} xKey="label" money={false} series={[{ key: 'orders', name: 'Orders', color: 'var(--viz-1)' }]} labelFmt={(l) => `${l}:00`} format={(v) => `${v} orders`} /></ChartCard>; }}</Panel>
      </div>

      <Panel state={tbls} h="h-40">{(c) => (
        <Card className="overflow-x-auto p-4">
          <h3 className="mb-3 font-semibold">Table performance</h3>
          {c.rows.length === 0 ? <p className="py-6 text-center text-sm text-neutral-500">No dine-in orders in this period.</p> : (
            <table className="w-full min-w-[520px] text-sm"><thead><tr className="text-left text-xs text-neutral-500"><th className="pb-2">Table</th>{multi && <th className="pb-2">Branch</th>}<th className="pb-2 text-right">Orders</th><th className="pb-2 text-right">Net sales</th><th className="pb-2 text-right">Seatings</th><th className="pb-2 text-right">Avg. stay</th></tr></thead>
              <tbody>{c.rows.map((r) => <tr key={r.table} className="border-t dark:border-neutral-800"><td className="py-1.5 font-medium">Table {r.number}</td>{multi && <td>{r.branch}</td>}<td className="text-right">{r.orders}</td><td className="text-right tabular-nums">{money(r.netSales)}</td><td className="text-right">{r.sessions}</td><td className="text-right">{r.avgMinutes ? `${r.avgMinutes} min` : '—'}</td></tr>)}</tbody></table>
          )}
        </Card>
      )}</Panel>

      {multi && <Panel state={cmp} h="h-48">{(c) => (
        <ChartCard title="Branch comparison" subtitle="Net revenue and expenses by branch" legend={[{ label: 'Net revenue', color: 'var(--viz-1)' }, { label: 'Expenses', color: 'var(--viz-2)' }]} table={{ columns: ['Branch', 'Orders', 'Net revenue', 'Expenses', 'Profit'], rows: [...c.rows.map((r) => [r.branch.name, r.orders, money(r.netRevenue), money(r.expenses), money(r.profit)]), ['All branches', c.totals.orders, money(c.totals.netRevenue), money(c.totals.expenses), money(c.totals.profit)]] }}>
          <Columns data={c.rows.map((r) => ({ label: r.branch.name, netRevenue: r.netRevenue, expenses: r.expenses }))} series={[{ key: 'netRevenue', name: 'Net revenue', color: 'var(--viz-1)' }, { key: 'expenses', name: 'Expenses', color: 'var(--viz-2)' }]} />
        </ChartCard>
      )}</Panel>}
    </div>
  );
}
