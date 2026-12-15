import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { placeLabel } from './place';
import { cancelledText, delayedText, newOrderText, testText } from '@rms/shared';
import { AnnouncementQueue } from './voiceQueue';

const STORE = 'rms-kds-voice';
const hasSpeech = () => typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
const norm = (l) => String(l || '').toLowerCase().replace('_', '-');

let audioCtx;
function ctx() {
  if (typeof window === 'undefined') return null;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  audioCtx ??= new AC();
  return audioCtx;
}

/** A short two-tone chime generated on the fly (no audio file to ship or lose). */
function chime(volume) {
  const c = ctx();
  if (!c || volume <= 0) return Promise.resolve();
  const t0 = c.currentTime;
  const gain = c.createGain();
  gain.connect(c.destination);
  gain.gain.setValueAtTime(0.0001, t0);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, 0.35 * volume), t0 + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.9);
  [[880, 0], [1175, 0.28]].forEach(([f, d]) => {
    const o = c.createOscillator();
    o.type = 'sine'; o.frequency.value = f;
    o.connect(gain); o.start(t0 + d); o.stop(t0 + d + 0.5);
  });
  return new Promise((r) => setTimeout(r, 900));
}

function pickVoice(lang) {
  if (!hasSpeech()) return null;
  const voices = window.speechSynthesis.getVoices();
  if (lang === 'hi') return voices.find((v) => norm(v.lang).startsWith('hi')) || null;
  return voices.find((v) => norm(v.lang) === 'en-in') || voices.find((v) => norm(v.lang).startsWith('en')) || null;
}

function say(text, lang, volume) {
  return new Promise((resolve, reject) => {
    if (!hasSpeech()) { reject(new Error('Speech synthesis is not available')); return; }
    const u = new SpeechSynthesisUtterance(text);
    const v = pickVoice(lang);
    if (v) { u.voice = v; u.lang = v.lang; } else u.lang = lang === 'hi' ? 'hi-IN' : 'en-IN';
    u.volume = Math.min(1, Math.max(0, volume));
    u.rate = 0.95;
    u.onend = () => resolve();
    u.onerror = (e) => (e.error === 'canceled' || e.error === 'interrupted' ? resolve() : reject(new Error(e.error || 'speech error')));
    window.speechSynthesis.speak(u);
  });
}

const load = () => { try { return JSON.parse(localStorage.getItem(STORE) || '{}'); } catch { return {}; } };

/**
 * Voice alerts for the kitchen screen: chime + spoken announcement in Hindi or English, a queue so announcements never
 * talk over each other, de-duplication, volume, mute, repeat and test. Browsers refuse sound until the user interacts,
 * so nothing plays until `unlock()` is called from a click.
 */
export function useKitchenVoice(defaults = {}) {
  const saved = useMemo(load, []);
  const [unlocked, setUnlocked] = useState(false);
  const [enabled, setEnabledState] = useState(saved.enabled ?? defaults.enabled ?? true);
  const [lang, setLangState] = useState(saved.lang ?? defaults.language ?? 'en');
  const [volume, setVolumeState] = useState(saved.volume ?? defaults.volume ?? 1);
  const [queued, setQueued] = useState(0);
  const [lastText, setLastText] = useState('');
  const [problem, setProblem] = useState(null); // human-readable reason voice is degraded
  const [voices, setVoices] = useState({ speech: false, hindi: false });

  const live = useRef({ enabled, lang, volume, unlocked });
  live.current = { enabled, lang, volume, unlocked };

  const queueRef = useRef(null);
  if (!queueRef.current) {
    queueRef.current = new AnnouncementQueue({
      speak: async (item) => {
        const { lang: want, volume: vol } = live.current;
        await chime(vol);
        if (!hasSpeech()) { setProblem('This browser cannot speak. Visual alerts only.'); return; }
        // Hindi needs an installed Hindi voice; without one the English wording is spoken instead of mangled Hindi.
        const useHindi = want === 'hi' && pickVoice('hi');
        if (want === 'hi' && !useHindi) setProblem('No Hindi voice is installed on this device, so announcements are spoken in English.'); else setProblem(null);
        await say(item.text(useHindi ? 'hi' : 'en'), useHindi ? 'hi' : 'en', vol);
      },
      onChange: () => { setQueued(queueRef.current.length); const l = queueRef.current.last; if (l) setLastText(l.preview || ''); },
    });
  }
  const queue = queueRef.current;
  useEffect(() => { queue.setEnabled(enabled && unlocked); }, [enabled, unlocked, queue]);

  useEffect(() => {
    if (!hasSpeech()) { setVoices({ speech: false, hindi: false }); return undefined; }
    const refresh = () => setVoices({ speech: true, hindi: Boolean(pickVoice('hi')) });
    refresh();
    window.speechSynthesis.addEventListener?.('voiceschanged', refresh);
    return () => window.speechSynthesis.removeEventListener?.('voiceschanged', refresh);
  }, []);

  useEffect(() => { try { localStorage.setItem(STORE, JSON.stringify({ enabled, lang, volume })); } catch { /* storage unavailable */ } }, [enabled, lang, volume]);
  useEffect(() => () => { queue.clear(); if (hasSpeech()) window.speechSynthesis.cancel(); }, [queue]);

  const unlock = useCallback(async () => {
    const c = ctx();
    try { await c?.resume(); } catch { /* ignore */ }
    if (hasSpeech()) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; window.speechSynthesis.speak(u); }
    await chime(live.current.volume * 0.6);
    setUnlocked(true);
  }, []);

  /** `build(lang)` returns the text for a language; `key` prevents the same event being announced twice. */
  const announce = useCallback((key, build, preview) => queue.enqueue({ key, text: build, preview }), [queue]);
  const announceOrder = useCallback((group) => announce(`new:${group.orderId}:${group.station || 'all'}`, (l) => newOrderText({ tableNumber: group.tableNumber, orderType: group.orderType, items: group.items, specialInstructions: group.specialInstructions }, l), `New order - ${placeLabel(group)}`), [announce]);
  const announceCancelled = useCallback((g) => announce(`cancel:${g.orderId}`, (l) => cancelledText(g, l), `Order cancelled - ${placeLabel(g)}`), [announce]);
  const announceDelayed = useCallback((g) => announce(`delay:${g.orderId}`, (l) => delayedText(g, l), `Delayed - ${placeLabel(g)}`), [announce]);
  const repeat = useCallback(() => queue.repeatLast(), [queue]);
  const test = useCallback(async () => {
    if (!live.current.unlocked) await unlock(); // the click that pressed Test is the user gesture browsers require
    queue.enqueue({ key: undefined, text: (l) => testText(l), preview: 'Test announcement', force: true });
  }, [queue, unlock]);

  return {
    hasSavedPrefs: Object.keys(saved).length > 0, unlocked, unlock, enabled, setEnabled: setEnabledState, lang, setLang: setLangState, volume, setVolume: setVolumeState,
    queued, lastText, problem, canSpeak: voices.speech, hasHindiVoice: voices.hindi,
    announceOrder, announceCancelled, announceDelayed, repeat, test,
  };
}
