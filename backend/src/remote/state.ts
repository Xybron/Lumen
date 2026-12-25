import { randomBytes } from 'node:crypto';
import type { StationMessage } from '../../../shared/remote-control.js';

// How what phones see reaches them: named sections with versions, so that only what changed is sent.

/** New each time Lumen starts, so a phone never takes an old section for the newest one. */
const START = randomBytes(6).toString('base64url');
let versions = 0;
export interface Versioned { v: string; d: unknown }
/** One of the door's own sections. Its version changes only when what it says does. */
export class OwnSection implements Versioned {
  v = ''; d: unknown = null;
  private text = '';
  /** True when it says something new. */
  set(d: unknown) {
    const text = JSON.stringify(d);
    if (text === this.text) return false;
    this.text = text; this.d = d; this.v = `${START}.${++versions}`;
    return true;
  }
}

/** States that may be on their way at once. On a slow network the next one then has only the newest of everything. */
const WINDOW = 2;
/** What one connection was sent. */
export class StateFeed {
  private known = new Map<string, string>();
  private sent = 0; private got = 0;
  constructor(private readonly send: (message: StationMessage) => void) {}
  /** The phone wants its state here from now on, and says what it has. */
  begin(have: Record<string, string>) { this.known = new Map(Object.entries(have)); this.got = this.sent; }
  private get full() { return this.sent - this.got >= WINDOW; }
  /** The phone has this state. True when something may have waited for that. */
  arrived(n: number) { const { full } = this; if (n <= this.sent) this.got = Math.max(this.got, n); return full; }
  /** window: when there is room for it. now: an answer comes right behind it. always: even when nothing changed. */
  push(sections: Map<string, Versioned>, when: 'window' | 'now' | 'always') {
    if (when === 'window' && this.full) return;
    const set: Record<string, Versioned> = {}, drop = [...this.known.keys()].filter(name => !sections.has(name));
    for (const [name, { v, d }] of sections) if (this.known.get(name) !== v) { set[name] = { v, d }; this.known.set(name, v); }
    for (const name of drop) this.known.delete(name);
    if (when === 'always' || drop.length || Object.keys(set).length) this.send({ t: 'state', n: ++this.sent, set, drop });
  }
}
