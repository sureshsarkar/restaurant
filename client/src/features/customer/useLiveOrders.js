import { useCallback, useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { getSessionToken, guestApi } from '@/services/customerApi';

/**
 * Orders for this table session, kept fresh by Socket.IO. If the socket is down the list is polled instead,
 * and every reconnect triggers a full resync so no update is missed. Event ids are de-duplicated.
 */
export function useLiveOrders(enabled, { onSessionChange } = {}) {
  const [orders, setOrders] = useState(null);
  const [live, setLive] = useState(false);
  const [error, setError] = useState(null);
  const seen = useRef(new Set());
  const sessionCb = useRef(onSessionChange);
  sessionCb.current = onSessionChange;

  const refresh = useCallback(async () => {
    try { setOrders(await guestApi.orders()); setError(null); } catch (e) { setError(e); }
  }, []);

  useEffect(() => {
    if (!enabled) return undefined;
    refresh();
    const socket = io(import.meta.env.VITE_API_URL || undefined, {
      auth: (cb) => cb({ tableToken: getSessionToken() }), // fresh token on every (re)connect
      transports: ['websocket', 'polling'], reconnectionDelayMax: 8000,
    });
    socket.on('connect', () => { setLive(true); refresh(); });
    socket.on('disconnect', () => setLive(false));
    socket.on('connect_error', () => setLive(false));
    const onEvent = (e) => { if (e?.eventId) { if (seen.current.has(e.eventId)) return; seen.current.add(e.eventId); } refresh(); };
    socket.on('order:updated', onEvent);
    socket.on('order:created', onEvent);
    socket.on('order:cancelled', onEvent);
    socket.on('payment:success', onEvent);
    socket.on('payment:failed', onEvent);
    socket.on('session:updated', (e) => { onEvent(e); sessionCb.current?.('updated', e); }); // the table was changed (guests moved)
    socket.on('session:closed', (e) => sessionCb.current?.('closed', e)); // staff closed the table or merged it into another
    const poll = setInterval(() => { if (!socket.connected) refresh(); }, 12000);
    const onVisible = () => { if (document.visibilityState === 'visible') refresh(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => { clearInterval(poll); document.removeEventListener('visibilitychange', onVisible); socket.close(); };
  }, [enabled, refresh]);

  return { orders, live, error, refresh };
}
