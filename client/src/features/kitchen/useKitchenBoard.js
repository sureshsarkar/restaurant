import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { getAccessToken, kitchenApi } from '@/services/api';
import { errorMessage } from '@/utils/errors';

const KEY = (b) => `rms-kds-announced:${b}`;
const GONE = ['served', 'cancelled'];

function readSeen(branchId) {
  try { const raw = localStorage.getItem(KEY(branchId)); return raw === null ? null : new Set(JSON.parse(raw)); } catch { return null; }
}
function writeSeen(branchId, set) {
  try { localStorage.setItem(KEY(branchId), JSON.stringify([...set].slice(-500))); } catch { /* storage unavailable */ }
}

/**
 * Live kitchen board. A snapshot from the API is the source of truth; Socket.IO events keep it current between snapshots.
 * Every reconnect (and a 30 s heartbeat, and returning to the tab) re-fetches the snapshot, so orders that arrived while
 * the connection was down are recovered and announced once. Announced ticket ids are remembered in localStorage so a
 * page reload never replays old orders, and socket + snapshot never announce the same ticket twice.
 */
export function useKitchenBoard({ branchId, onNewOrders, onCancelled, onDelayed }) {
  const [board, setBoard] = useState({ tickets: {}, stations: [], delayedAfterMin: 25, voice: null, loaded: false });
  const [connection, setConnection] = useState('connecting');
  const [error, setError] = useState(null);
  const [recovered, setRecovered] = useState(0);
  const offset = useRef(0); // server clock minus this device's clock, so timers are right even on a TV with a wrong clock
  const seen = useRef(new Set());
  const eventIds = useRef(new Set());
  const pending = useRef({ tickets: [], timer: null, recovered: false });
  const cb = useRef({});
  cb.current = { onNewOrders, onCancelled, onDelayed };
  const reqId = useRef(0);

  const flush = useCallback(() => {
    const p = pending.current;
    p.timer = null;
    const groups = new Map();
    for (const t of p.tickets) {
      if (!groups.has(t.orderId)) groups.set(t.orderId, { orderId: t.orderId, orderNo: t.orderNo, tableNumber: t.tableNumber, orderType: t.orderType, priority: t.priority, specialInstructions: t.specialInstructions, tickets: [], recovered: p.recovered });
      groups.get(t.orderId).tickets.push(t);
    }
    const wasRecovered = p.recovered;
    p.tickets = []; p.recovered = false;
    if (groups.size) {
      if (wasRecovered) setRecovered((n) => n + groups.size);
      cb.current.onNewOrders?.([...groups.values()]);
    }
  }, []);

  // Tickets of one order arrive as a burst (one per station); wait briefly so the order is announced once, as a whole.
  const queueNew = useCallback((tickets, isRecovered) => {
    const fresh = tickets.filter((t) => !seen.current.has(t._id));
    if (!fresh.length) return;
    fresh.forEach((t) => seen.current.add(t._id));
    writeSeen(branchId, seen.current);
    const p = pending.current;
    p.tickets.push(...fresh.filter((t) => t.status === 'new')); // a ticket already being cooked needs no "new order" call
    p.recovered ||= isRecovered;
    if (p.tickets.length && !p.timer) p.timer = setTimeout(flush, 500);
  }, [branchId, flush]);

  const upsert = useCallback((t) => {
    setBoard((b) => {
      const tickets = { ...b.tickets };
      if (GONE.includes(t.status)) delete tickets[t._id]; else tickets[t._id] = t;
      return { ...b, tickets };
    });
  }, []);

  const refresh = useCallback(async () => {
    const id = ++reqId.current;
    try {
      const d = await kitchenApi.board({ branch: branchId });
      if (id !== reqId.current) return; // a newer request already answered
      offset.current = Date.parse(d.serverTime) - Date.now();
      const first = seen.current.size === 0 && readSeen(branchId) === null;
      setBoard({ tickets: Object.fromEntries(d.tickets.map((t) => [t._id, t])), stations: d.stations, delayedAfterMin: d.delayedAfterMin, voice: d.voice, loaded: true });
      setError(null);
      if (first) { d.tickets.forEach((t) => seen.current.add(t._id)); writeSeen(branchId, seen.current); } // first ever open: don't announce the existing backlog
      else queueNew(d.tickets, true);
    } catch (e) {
      if (id === reqId.current) setError(errorMessage(e, 'Could not load the kitchen board'));
    }
  }, [branchId, queueNew]);

  useEffect(() => {
    if (!branchId) return undefined;
    seen.current = readSeen(branchId) || new Set();
    eventIds.current = new Set();
    setBoard({ tickets: {}, stations: [], delayedAfterMin: 25, voice: null, loaded: false });
    refresh();

    const socket = io(import.meta.env.VITE_API_URL || undefined, {
      auth: (done) => done({ token: getAccessToken() }), // evaluated on every (re)connect, so a refreshed token is used
      transports: ['websocket', 'polling'], reconnectionDelayMax: 6000,
    });
    const fresh = (e) => { if (!e?.eventId) return true; if (eventIds.current.has(e.eventId)) return false; eventIds.current.add(e.eventId); if (eventIds.current.size > 800) eventIds.current = new Set([...eventIds.current].slice(-400)); return true; };

    socket.on('connect', () => { setConnection('live'); refresh(); });
    socket.on('disconnect', () => setConnection('offline'));
    socket.on('connect_error', () => { setConnection('offline'); refresh(); /* a 401 here refreshes the access token for the next attempt */ });
    socket.on('ticket:created', (e) => { if (!fresh(e)) return; upsert(e.ticket); queueNew([e.ticket], false); });
    socket.on('ticket:updated', (e) => {
      if (!fresh(e)) return;
      upsert(e.ticket);
      if (e.ticket.status === 'cancelled') cb.current.onCancelled?.({ orderId: e.ticket.orderId, orderNo: e.ticket.orderNo, tableNumber: e.ticket.tableNumber, orderType: e.ticket.orderType });
    });
    socket.on('order:delayed', (e) => {
      if (!fresh(e)) return;
      setBoard((b) => ({ ...b, tickets: Object.fromEntries(Object.entries(b.tickets).map(([id, t]) => [id, t.orderId === e.orderId ? { ...t, delayed: true } : t])) }));
      cb.current.onDelayed?.({ orderId: e.orderId, orderNo: e.orderNo, tableNumber: e.tableNumber, orderType: e.orderType, waitedMin: e.waitedMin });
    });

    const heartbeat = setInterval(refresh, 30_000);
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', refresh);
    return () => {
      clearInterval(heartbeat); clearTimeout(pending.current.timer); pending.current = { tickets: [], timer: null, recovered: false };
      document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('online', refresh);
      socket.close();
    };
  }, [branchId, refresh, upsert, queueNew]);

  const now = useCallback(() => Date.now() + offset.current, []);
  return { ...board, connection, error, recovered, clearRecovered: () => setRecovered(0), upsert, refresh, now };
}
