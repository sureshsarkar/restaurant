/**
 * Sequential announcement queue with de-duplication. Browser-free: the caller injects `speak(item)`,
 * which must resolve when the announcement has finished (or reject if it failed).
 */
export class AnnouncementQueue {
  constructor({ speak, now = () => Date.now(), dedupeMs = 10 * 60_000, maxQueued = 30, speakTimeoutMs = 45_000, onChange = () => {} }) {
    this.speak = speak;
    this.now = now;
    this.dedupeMs = dedupeMs;
    this.maxQueued = maxQueued;
    this.speakTimeoutMs = speakTimeoutMs;
    this.onChange = onChange;
    this.queue = [];
    this.seen = new Map(); // key -> time first accepted
    this.current = null;
    this.last = null;
    this.enabled = true;
    this.running = false;
  }

  get length() { return this.queue.length + (this.current ? 1 : 0); }

  /**
   * Returns true when queued, false when it was a duplicate (same key inside the window) or voice is muted.
   * Muted announcements are remembered (so they are never replayed on unmute and Repeat can still say them) but not queued.
   */
  enqueue(item) {
    const t = this.now();
    for (const [k, at] of this.seen) if (t - at > this.dedupeMs) this.seen.delete(k);
    if (item.key != null) {
      if (this.seen.has(item.key)) return false;
      this.seen.set(item.key, t);
    }
    if (!this.enabled && !item.force) { this.last = item; this.onChange(); return false; }
    if (this.queue.length >= this.maxQueued) this.queue.shift(); // drop the oldest rather than fall minutes behind
    this.queue.push(item);
    this.onChange();
    this.#run();
    return true;
  }

  /** Replays the most recent announcement; bypasses de-duplication on purpose. */
  repeatLast() {
    if (!this.last) return false;
    this.queue.push({ ...this.last, key: undefined, repeat: true, force: true }); // an explicit request: speak even when muted
    this.onChange();
    this.#run();
    return true;
  }

  clear() { this.queue = []; this.onChange(); }
  setEnabled(v) { this.enabled = Boolean(v); if (!v) this.clear(); else this.#run(); }

  async #run() {
    if (this.running) return;
    this.running = true;
    try {
      while (this.queue.length) {
        if (!this.enabled && !this.queue[0].force) { this.queue.shift(); continue; }
        this.current = this.queue.shift();
        this.last = this.current.repeat ? this.last : this.current;
        this.onChange();
        try {
          await Promise.race([
            this.speak(this.current),
            new Promise((_, rej) => setTimeout(() => rej(new Error('announcement timed out')), this.speakTimeoutMs)),
          ]);
        } catch (err) {
          this.current.onError?.(err);
        }
        this.current = null;
      }
    } finally {
      this.running = false;
      this.current = null;
      this.onChange();
    }
  }
}
