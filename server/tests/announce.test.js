import { describe, it, expect, vi } from 'vitest';
import { cancelledText, delayedText, newOrderText, numberWord, testText } from '@rms/shared';
import { AnnouncementQueue } from '../../client/src/features/kitchen/voiceQueue.js';

const order = {
  tableNumber: 2,
  items: [
    { name: 'Margherita Pizza', nameHi: 'पिज्जा', quantity: 2, size: 'Large' },
    { name: 'Cold Coffee', nameHi: 'कोल्ड कॉफी', quantity: 1 },
    { name: 'French Fries', nameHi: 'फ्रेंच फ्राइज', quantity: 2 },
  ],
};

describe('announcement text', () => {
  it('English matches the specified wording', () => {
    expect(newOrderText(order, 'en')).toBe(
      'Attention kitchen staff. New order received from table number two. Two large Margherita Pizza, one Cold Coffee and two French Fries. Please prepare the order.',
    );
  });

  it('Hindi matches the specified wording', () => {
    expect(newOrderText(order, 'hi')).toBe(
      'किचन स्टाफ ध्यान दें। टेबल नंबर दो से नया ऑर्डर आया है। दो लार्ज पिज्जा, एक कोल्ड कॉफी और दो फ्रेंच फ्राइज तैयार करें।',
    );
  });

  it('includes extras, per-item notes and the order instruction; falls back to the English name without a Hindi one', () => {
    const o = { tableNumber: 12, specialInstructions: 'No onion', items: [{ name: 'Pasta', quantity: 1, addOns: ['Extra Cheese', 'Olives'], notes: 'less spicy' }] };
    expect(newOrderText(o, 'en')).toContain('One Pasta with Extra Cheese and Olives, note: less spicy');
    expect(newOrderText(o, 'en')).toContain('table number twelve');
    expect(newOrderText(o, 'en')).toMatch(/Special instruction: No onion\.$/);
    expect(newOrderText(o, 'hi')).toContain('एक Pasta Extra Cheese और Olives के साथ');
    expect(newOrderText(o, 'hi')).toContain('विशेष निर्देश: No onion');
  });

  it('a single item has no "and"; numbers above twenty are spoken as digits', () => {
    expect(newOrderText({ tableNumber: 25, items: [{ name: 'Tea', quantity: 30 }] }, 'en')).toContain('table number 25. 30 Tea.');
    expect(numberWord(0, 'en')).toBe('zero');
    expect(numberWord(20, 'hi')).toBe('बीस');
    expect(numberWord(21, 'hi')).toBe('21');
  });

  it('cancel, delayed and test messages exist in both languages', () => {
    expect(cancelledText({ tableNumber: 3 }, 'en')).toBe('Attention kitchen staff. The order for table number three has been cancelled.');
    expect(cancelledText({ tableNumber: 3 }, 'hi')).toContain('टेबल नंबर तीन का ऑर्डर रद्द');
    expect(delayedText({ tableNumber: 1 }, 'en')).toContain('table number one is delayed');
    expect(delayedText({ tableNumber: 1 }, 'hi')).toContain('देरी');
    expect(testText('en')).toMatch(/test announcement/);
    expect(testText('hi')).toMatch(/परीक्षण/);
  });
});

describe('AnnouncementQueue', () => {
  const make = (speak, extra = {}) => new AnnouncementQueue({ speak, ...extra });
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it('speaks one item at a time, in order', async () => {
    const log = [];
    let release;
    const q = make((i) => new Promise((res) => { log.push(`start ${i.text}`); release = () => { log.push(`end ${i.text}`); res(); }; }));
    q.enqueue({ key: 'a', text: 'A' });
    q.enqueue({ key: 'b', text: 'B' });
    await tick();
    expect(log).toEqual(['start A']); // B waits
    expect(q.length).toBe(2);
    release(); await tick();
    expect(log).toEqual(['start A', 'end A', 'start B']);
    release(); await tick();
    expect(q.length).toBe(0);
  });

  it('refuses a duplicate key inside the window but accepts it after the window passes', async () => {
    let t = 1000;
    const speak = vi.fn(async () => {});
    const q = make(speak, { now: () => t, dedupeMs: 60_000 });
    expect(q.enqueue({ key: 'order:1', text: 'x' })).toBe(true);
    expect(q.enqueue({ key: 'order:1', text: 'x' })).toBe(false);
    await tick();
    t += 61_000;
    expect(q.enqueue({ key: 'order:1', text: 'x' })).toBe(true);
    await tick();
    expect(speak).toHaveBeenCalledTimes(2);
  });

  it('a failing announcement does not block the ones behind it', async () => {
    const spoken = [];
    const onError = vi.fn();
    const q = make(async (i) => { if (i.text === 'bad') throw new Error('synth failed'); spoken.push(i.text); });
    q.enqueue({ key: 1, text: 'bad', onError });
    q.enqueue({ key: 2, text: 'good' });
    await tick(); await tick();
    expect(spoken).toEqual(['good']);
    expect(onError).toHaveBeenCalledOnce();
  });

  it('a stuck speech engine is abandoned after the timeout so the queue keeps moving', async () => {
    const spoken = [];
    const q = make((i) => (i.text === 'stuck' ? new Promise(() => {}) : (spoken.push(i.text), Promise.resolve())), { speakTimeoutMs: 20 });
    q.enqueue({ key: 1, text: 'stuck' });
    q.enqueue({ key: 2, text: 'next' });
    await new Promise((r) => setTimeout(r, 80));
    expect(spoken).toEqual(['next']);
  });

  it('repeatLast replays the latest announcement even though its key was already used', async () => {
    const spoken = [];
    const q = make(async (i) => { spoken.push(i.text); });
    expect(q.repeatLast()).toBe(false); // nothing to repeat yet
    q.enqueue({ key: 'k', text: 'first' }); await tick();
    q.enqueue({ key: 'j', text: 'second' }); await tick();
    expect(q.repeatLast()).toBe(true); await tick();
    q.repeatLast(); await tick();
    expect(spoken).toEqual(['first', 'second', 'second', 'second']);
  });

  it('when muted nothing is queued; unmuting never replays what arrived while muted, but Repeat can still say it', async () => {
    const speak = vi.fn(async () => {});
    const q = make(speak);
    q.setEnabled(false);
    expect(q.enqueue({ key: 1, text: 'muted' })).toBe(false);
    await tick();
    expect(speak).not.toHaveBeenCalled();
    q.setEnabled(true);
    await tick();
    expect(speak).not.toHaveBeenCalled();
    expect(q.repeatLast()).toBe(true);
    await tick();
    expect(speak).toHaveBeenCalledTimes(1);
    expect(speak.mock.calls[0][0].text).toBe('muted');
  });

  it('a forced item (Test button) is spoken while muted, and muting stays in force afterwards', async () => {
    const spoken = [];
    const q = make(async (i) => { spoken.push(i.text); });
    q.setEnabled(false);
    q.enqueue({ key: undefined, text: 'test', force: true });
    await tick();
    expect(spoken).toEqual(['test']);
    expect(q.enqueue({ key: 'o1', text: 'real order' })).toBe(false);
    await tick();
    expect(spoken).toEqual(['test']);
  });

  it('keeps the queue bounded by dropping the oldest items', async () => {
    const spoken = [];
    let release;
    const q = make((i) => new Promise((res) => { spoken.push(i.text); release = res; }), { maxQueued: 3 });
    for (let n = 0; n < 8; n++) q.enqueue({ key: n, text: `m${n}` });
    await tick();
    expect(spoken).toEqual(['m0']);
    const rest = [];
    for (let i = 0; i < 4; i++) { release(); await tick(); }
    expect(q.length).toBeLessThanOrEqual(1);
    expect(spoken).toEqual(['m0', 'm5', 'm6', 'm7']); // m1-m4 were dropped as stale
    void rest;
  });
});
