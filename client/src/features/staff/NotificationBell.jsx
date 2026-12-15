import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell } from 'lucide-react';
import { waiterApi } from '@/services/api';
import { useLive } from './useLive';
import { Button } from '@/components/ui/button';
import { since } from './tableStyles';

/** Header bell: the latest notifications for this person's role, live, with an unread count. */
export default function NotificationBell({ branchId }) {
  const [data, setData] = useState({ unread: 0, items: [] });
  const [open, setOpen] = useState(false);
  const box = useRef(null);
  const load = useCallback(() => { if (branchId) waiterApi.notifications(branchId).then(setData).catch(() => {}); }, [branchId]);
  useEffect(() => { load(); }, [load]);
  useLive({ events: ['notification:new'], refresh: load, enabled: !!branchId, heartbeat: 60_000 });
  useEffect(() => {
    if (!open) return undefined;
    const away = (e) => { if (box.current && !box.current.contains(e.target)) setOpen(false); };
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', away); document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]);

  const readAll = async () => { try { await waiterApi.readNotifications([]); load(); } catch { /* shown again next time */ } };
  return (
    <div className="relative" ref={box}>
      <Button variant="ghost" size="icon" aria-label={`Notifications${data.unread ? `, ${data.unread} unread` : ''}`} aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <Bell className="h-4 w-4" />
        {data.unread > 0 && <span className="absolute right-0.5 top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">{data.unread > 9 ? '9+' : data.unread}</span>}
      </Button>
      {open && (
        <div role="region" aria-label="Notifications" className="absolute right-0 top-11 z-40 w-[min(22rem,90vw)] rounded-xl border border-neutral-200 bg-white shadow-xl dark:border-neutral-700 dark:bg-charcoal-900">
          <div className="flex items-center justify-between border-b px-3 py-2 dark:border-neutral-800"><b className="text-sm">Notifications</b>{data.unread > 0 && <button className="text-xs text-brand-600 hover:underline" onClick={readAll}>Mark all read</button>}</div>
          <ul className="max-h-80 divide-y overflow-auto dark:divide-neutral-800">
            {!data.items.length ? <li className="p-6 text-center text-sm text-neutral-500">You are all caught up.</li> : data.items.map((n) => (
              <li key={n._id} className={`px-3 py-2 text-sm ${n.read ? 'opacity-60' : ''}`}><p className="font-medium">{n.title}</p>{n.message && <p className="text-xs text-neutral-500">{n.message}</p>}<p className="text-[11px] text-neutral-400">{since(n.createdAt, Date.now())} ago</p></li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
