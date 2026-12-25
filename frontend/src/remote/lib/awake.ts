/** What counts as a touch. All of them because no browser lets every one of them start a video. */
const TOUCHES = ['pointerup', 'touchend', 'click', 'keydown'] as const;
export interface AwakeWays {
  /** Inside a touch, before anything waits: only then may a page start videos and keep the screen on. */
  touched(): void;
  /** Nobody touched the phone for an hour. */
  slept(): void;
}

/** Keeps the screen on while someone works with it, and notices when nobody does any more. */
export class Awake {
  private lock: WakeLockSentinel | null = null;
  private wanted = false;
  private asking = false;
  private at = Date.now();
  private timer: ReturnType<typeof setTimeout> | undefined;
  constructor(private readonly ways: AwakeWays, private readonly idleMs: number) {
    for (const name of TOUCHES) document.addEventListener(name, this.touch, { capture: true, passive: true });
    this.look();
  }
  /** Someone is there: they opened the page, or came back to it. */
  here() { this.at = Date.now(); }
  /** The screen stays on from now on, or may go dark. */
  keep(on: boolean) {
    if (on === this.wanted) return;
    this.wanted = on;
    if (on) this.ask(); else { this.lock?.release().catch(() => {}); this.lock = null; }
  }
  close() { this.keep(false); clearTimeout(this.timer); for (const name of TOUCHES) document.removeEventListener(name, this.touch, { capture: true }); }

  private readonly touch = () => { this.here(); this.ways.touched(); if (this.wanted) this.ask(); };
  /** The browser lets go by itself when the page is hidden, and may refuse, for example with little battery left. */
  private ask() {
    if (this.asking || this.lock && !this.lock.released || !navigator.wakeLock) return;
    this.asking = true;
    navigator.wakeLock.request('screen').then(lock => { if (this.wanted) this.lock = lock; else lock.release().catch(() => {}); }, () => {}).finally(() => { this.asking = false; });
  }
  private look() {
    const left = this.at + this.idleMs - Date.now();
    if (left <= 0) { this.here(); this.ways.slept(); }
    this.timer = setTimeout(() => this.look(), left > 0 ? left : this.idleMs);
  }
}
