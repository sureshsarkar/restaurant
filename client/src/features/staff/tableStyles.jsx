import { cn } from '@/lib/utils';

// Colours follow the specification: green free, red occupied, yellow reserved, blue preparing, purple bill, grey cleaning/unavailable.
export const STATUS = {
  available: { label: 'Available', tile: 'border-green-500/50 bg-green-50 dark:bg-green-500/10', dot: 'bg-green-500', text: 'text-green-700 dark:text-green-400' },
  occupied: { label: 'Occupied', tile: 'border-red-500/50 bg-red-50 dark:bg-red-500/10', dot: 'bg-red-500', text: 'text-red-700 dark:text-red-400' },
  reserved: { label: 'Reserved', tile: 'border-yellow-500/60 bg-yellow-50 dark:bg-yellow-500/10', dot: 'bg-yellow-500', text: 'text-yellow-700 dark:text-yellow-400' },
  preparing: { label: 'Food preparing', tile: 'border-blue-500/50 bg-blue-50 dark:bg-blue-500/10', dot: 'bg-blue-500', text: 'text-blue-700 dark:text-blue-400' },
  bill_requested: { label: 'Bill requested', tile: 'border-purple-500/50 bg-purple-50 dark:bg-purple-500/10', dot: 'bg-purple-500', text: 'text-purple-700 dark:text-purple-400' },
  unavailable: { label: 'Cleaning / unavailable', tile: 'border-neutral-400/60 bg-neutral-100 dark:bg-neutral-800/60', dot: 'bg-neutral-400', text: 'text-neutral-600 dark:text-neutral-400' },
};

export const statusLabel = (t) => (t.status === 'unavailable' ? (t.unavailableReason === 'out_of_service' ? 'Out of service' : 'Needs cleaning') : STATUS[t.status]?.label || t.status);

export function StatusLegend({ counts }) {
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Table colours">
      {Object.entries(STATUS).map(([k, v]) => (
        <li key={k} className="flex items-center gap-1.5"><span className={cn('h-2.5 w-2.5 rounded-full', v.dot)} aria-hidden />{v.label}{counts ? <b className="ml-0.5">{counts[k] || 0}</b> : null}</li>
      ))}
    </ul>
  );
}

/** "42 min" / "1h 05m" since a timestamp, measured against the server's clock so a wrong tablet clock does not matter. */
export function since(ts, now) {
  if (!ts) return '';
  const m = Math.max(0, Math.floor((now - new Date(ts).getTime()) / 60000));
  return m < 1 ? '<1 min' : m < 60 ? `${m} min` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`;
}

export const REQUEST_LABEL = { waiter: 'Call waiter', water: 'Water', bill: 'Bill', assistance: 'Help', cleaning: 'Cleaning' };
