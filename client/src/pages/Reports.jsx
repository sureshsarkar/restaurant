import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { FileSpreadsheet, FileText, FileDown } from 'lucide-react';
import { analyticsApi } from '@/services/api';
import { errorMessage } from '@/utils/errors';
import { money } from '@/utils/customerFormat';
import { Button } from '@/components/ui/button';
import { Card, ErrorState, Skeleton } from '@/components/ui/card';
import { Select } from '@/components/ui/input';
import { addDays, today } from '@/components/ui/tabs';
import { BranchPicker, DateRange, useApi } from '@/features/analytics/common';

const fmt = (type, v) => (v == null || v === '' ? '' : type === 'money' ? money(v) : type === 'int' ? Number(v).toLocaleString('en-IN') : type === 'pct' ? `${Number(v).toFixed(1)}%` : String(v));

function ReportTable({ report }) {
  const num = (t) => t === 'money' || t === 'int' || t === 'pct';
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[560px] text-sm">
        <thead><tr className="border-b text-left text-xs text-neutral-500 dark:border-neutral-800">{report.columns.map((c) => <th key={c.key} className={`p-2 ${num(c.type) ? 'text-right' : ''}`}>{c.label}</th>)}</tr></thead>
        <tbody>
          {report.rows.length === 0 && <tr><td colSpan={report.columns.length} className="p-6 text-center text-neutral-500">No data for this period.</td></tr>}
          {report.rows.map((r, i) => <tr key={i} className="border-b last:border-0 dark:border-neutral-800">{report.columns.map((c) => <td key={c.key} className={`p-2 ${num(c.type) ? 'text-right tabular-nums' : ''}`}>{fmt(c.type, r[c.key])}</td>)}</tr>)}
          {report.totals && <tr className="border-t-2 font-semibold dark:border-neutral-700">{report.columns.map((c) => <td key={c.key} className={`p-2 ${num(c.type) ? 'text-right tabular-nums' : ''}`}>{fmt(c.type, report.totals[c.key])}</td>)}</tr>}
        </tbody>
      </table>
    </div>
  );
}

export default function Reports() {
  const [range, setRange] = useState({ from: addDays(today(), -29), to: today() });
  const [branch, setBranch] = useState('all');
  const [key, setKey] = useState('sales-daily');
  const [gran, setGran] = useState('day');
  const [busy, setBusy] = useState(null);
  const list = useApi(() => analyticsApi.reports(), []);
  const p = useMemo(() => ({ ...range, branch, ...(key === 'sales-daily' && { granularity: gran }) }), [range, branch, key, gran]);
  const rep = useApi(() => analyticsApi.report(key, p), [key, p]);
  const download = async (format) => {
    setBusy(format);
    try { await analyticsApi.download(key, format, p); toast.success(`${format.toUpperCase()} downloaded`); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(null); }
  };
  return (
    <div className="space-y-5">
      <div><h1 className="text-2xl font-bold">Reports & exports</h1><p className="text-sm text-neutral-500">Choose a report and a period, check it on screen, then download it as CSV, Excel or PDF.</p></div>
      <div className="flex flex-wrap items-center gap-3"><DateRange value={range} onChange={setRange} /><BranchPicker value={branch} onChange={setBranch} /></div>
      <div className="grid gap-4 lg:grid-cols-[260px_minmax(0,1fr)]">
        <div>
          {list.error ? <ErrorState message={list.error} onRetry={list.reload} /> : !list.data ? <Skeleton className="h-64" /> : (
            <ul className="space-y-1.5" aria-label="Reports">{list.data.map((r) => (
              <li key={r.key}><button type="button" onClick={() => setKey(r.key)} aria-current={key === r.key} className={`w-full rounded-lg border p-3 text-left transition-colors ${key === r.key ? 'border-brand-500 bg-brand-50 dark:bg-brand-500/10' : 'hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-900'}`}><p className="text-sm font-medium">{r.title}</p><p className="text-xs text-neutral-500">{r.blurb}</p></button></li>
            ))}</ul>
          )}
        </div>
        <Card className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div><h2 className="font-semibold">{rep.data?.title || 'Report'}</h2>{rep.data && <p className="text-xs text-neutral-500">{rep.data.subtitle}</p>}</div>
            <div className="flex flex-wrap items-center gap-2">
              {key === 'sales-daily' && <Select aria-label="Group by" className="w-32" value={gran} onChange={(e) => setGran(e.target.value)}>{[['day', 'By day'], ['week', 'By week'], ['month', 'By month'], ['year', 'By year']].map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select>}
              <Button size="sm" variant="outline" loading={busy === 'csv'} disabled={!rep.data} onClick={() => download('csv')}><FileText className="h-4 w-4" /> CSV</Button>
              <Button size="sm" variant="outline" loading={busy === 'xlsx'} disabled={!rep.data} onClick={() => download('xlsx')}><FileSpreadsheet className="h-4 w-4" /> Excel</Button>
              <Button size="sm" variant="outline" loading={busy === 'pdf'} disabled={!rep.data} onClick={() => download('pdf')}><FileDown className="h-4 w-4" /> PDF</Button>
            </div>
          </div>
          {rep.error ? <ErrorState message={rep.error} onRetry={rep.reload} /> : !rep.data ? <Skeleton className="h-64" /> : (
            <>
              {rep.data.notes?.map((n) => <p key={n} className="rounded-lg bg-neutral-50 p-2 text-xs text-neutral-600 dark:bg-neutral-900 dark:text-neutral-400">{n}</p>)}
              <ReportTable report={rep.data} />
            </>
          )}
        </Card>
      </div>
    </div>
  );
}
