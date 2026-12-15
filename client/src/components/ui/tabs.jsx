import { cn } from '@/lib/utils';

/** Simple accessible tab bar: `tabs` is [[key, label, badge?]]. The parent renders the active panel. */
export function Tabs({ tabs, value, onChange, className }) {
  return (
    <div role="tablist" className={cn('flex gap-1 overflow-x-auto border-b border-neutral-200 dark:border-neutral-800', className)}>
      {tabs.map(([key, label, badge]) => (
        <button key={key} role="tab" type="button" aria-selected={value === key} onClick={() => onChange(key)}
          className={cn('-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-3 py-2 text-sm font-medium transition-colors', value === key ? 'border-brand-500 text-brand-700 dark:text-brand-400' : 'border-transparent text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100')}>
          {label}
          {badge ? <span className="rounded-full bg-brand-500 px-1.5 text-[10px] font-semibold text-white">{badge}</span> : null}
        </button>
      ))}
    </div>
  );
}

export const today = () => new Date().toLocaleDateString('en-CA');
export const addDays = (day, n) => { const d = new Date(`${day}T00:00:00`); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };
export const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
export const fmtDateTime = (d) => (d ? new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '—');
export const fmtTime = (d) => (d ? new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }) : '—');
