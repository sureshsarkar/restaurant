import { useEffect, useRef, useState } from 'react';
import { io } from 'socket.io-client';
import { getAccessToken } from '@/services/api';

/**
 * Keeps a staff screen current. Any of `events` (Socket.IO) triggers a debounced `refresh()`; the screen therefore always
 * shows the server's snapshot rather than patching state by hand. It also refreshes on every reconnect, when the tab becomes
 * visible again, when the network returns, and every `heartbeat` ms, so nothing missed while offline stays missed.
 * `onEvent(name, payload)` lets a screen react (sound, toast) to individual events.
 */
export function useLive({ events, refresh, onEvent, heartbeat = 30_000, enabled = true }) {
  const [connection, setConnection] = useState('connecting');
  const fns = useRef({});
  fns.current = { refresh, onEvent };
  const key = events.join('|');

  useEffect(() => {
    if (!enabled) return undefined;
    let timer;
    const kick = () => { clearTimeout(timer); timer = setTimeout(() => fns.current.refresh?.(), 250); };
    const socket = io(import.meta.env.VITE_API_URL || undefined, {
      auth: (done) => done({ token: getAccessToken() }),
      transports: ['websocket', 'polling'], reconnectionDelayMax: 6000,
    });
    socket.on('connect', () => { setConnection('live'); kick(); });
    socket.on('disconnect', () => setConnection('offline'));
    socket.on('connect_error', () => setConnection('offline'));
    const seen = new Set();
    for (const name of key.split('|')) {
      socket.on(name, (payload) => {
        if (payload?.eventId) { if (seen.has(payload.eventId)) return; seen.add(payload.eventId); if (seen.size > 500) seen.clear(); }
        fns.current.onEvent?.(name, payload);
        kick();
      });
    }
    const beat = setInterval(() => document.visibilityState === 'visible' && fns.current.refresh?.(), heartbeat);
    const onVisible = () => document.visibilityState === 'visible' && fns.current.refresh?.();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => { clearTimeout(timer); clearInterval(beat); document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('online', onVisible); socket.close(); };
  }, [key, enabled, heartbeat]);

  return connection;
}

let ac;
/** A short attention beep (no audio file). Browsers only allow it after the user has interacted with the page. */
export function beep(kind = 'info') {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ac ??= new AC();
    if (ac.state === 'suspended') ac.resume();
    const t0 = ac.currentTime;
    const notes = kind === 'urgent' ? [880, 660, 880] : [660, 880];
    notes.forEach((f, i) => {
      const o = ac.createOscillator(); const g = ac.createGain();
      o.type = 'sine'; o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + i * 0.16);
      g.gain.exponentialRampToValueAtTime(0.25, t0 + i * 0.16 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + i * 0.16 + 0.14);
      o.connect(g); g.connect(ac.destination); o.start(t0 + i * 0.16); o.stop(t0 + i * 0.16 + 0.15);
    });
  } catch { /* sound unavailable: the on-screen alert still shows */ }
}
