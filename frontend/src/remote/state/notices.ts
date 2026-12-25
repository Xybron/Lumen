import { shallowReactive } from 'vue';
import type { RemoteArea } from '../../../../shared/remote-control.js';

export interface Notice {
  /** A newer notice with the same key takes this one's place. */
  key: string; text: string;
  /** Shown with this area when it is on screen, else with the first one. */
  area?: RemoteArea;
  action?: { label: string; run(): void };
  /** Has its own close button. */
  close?: true;
  /** Goes away by itself after this many milliseconds. */
  ms?: number;
}

/** Notices lie over the page, so nothing moves when one arrives. `say` tells screen readers. */
export function createNotices(say: (text: string) => void) {
  const shown = shallowReactive<(Notice & { id: number })[]>([]), timers = new Map<string, ReturnType<typeof setTimeout>>();
  let last = 0;
  function drop(key: string) {
    clearTimeout(timers.get(key)); timers.delete(key);
    const at = shown.findIndex(notice => notice.key === key);
    if (at >= 0) shown.splice(at, 1);
  }
  function add(notice: Notice) {
    drop(notice.key); shown.push({ ...notice, id: ++last }); say(notice.text);
    if (notice.ms) timers.set(notice.key, setTimeout(() => drop(notice.key), notice.ms));
  }
  return { shown, add, drop, has: (key: string) => shown.some(notice => notice.key === key), clear() { for (const { key } of [...shown]) drop(key); } };
}
export type Notices = ReturnType<typeof createNotices>;
