/** Nothing that arrives from the station may move what a finger is about to touch. A change
 * waits until the list has been left alone for a second; only the newest one is kept. */
export function createStill(quiet = 1000, now: () => number = () => performance.now()) {
  let touched = -Infinity, down = false, change: (() => void) | null = null, timer: ReturnType<typeof setTimeout> | undefined;
  function run() {
    clearTimeout(timer); timer = undefined;
    const left = down ? quiet : touched + quiet - now();
    if (left > 0) { timer = setTimeout(run, left); return; }
    const next = change; change = null; next?.();
  }
  return {
    down() { down = true; touched = now(); },
    up() { down = false; touched = now(); },
    later(next: () => void) { change = next; run(); },
    /** The person's own tap was answered: do it now, and drop what was waiting. */
    now(next: () => void) { change = null; clearTimeout(timer); next(); },
    dispose() { change = null; clearTimeout(timer); },
  };
}
export type Still = ReturnType<typeof createStill>;
