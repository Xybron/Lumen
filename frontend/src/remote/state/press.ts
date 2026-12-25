// Two taps in one place are one tap when something else is there by the second one: a button that lay below a
// sheet, a verse of the song that has just opened, Fade where Stop was. The thumb came for what was there before.
const TWICE = 500, NEAR = 40, REACH = 24;
const thing = (element: Element | null) => element?.closest('button, input') ?? element;
let first = { on: null as Element | null, x: 0, y: 0, at: -Infinity }, lifted = -Infinity, again = false;
/** What each finger went down on, and where the last one lifted. */
const under = new Map<number, Element | null>(); let last = { on: null as Element | null, x: 0, y: 0 };
function down({ target, clientX: x, clientY: y, pointerId }: PointerEvent) {
  const on = thing(target as Element); under.set(pointerId, on);
  again = performance.now() - lifted < TWICE && Math.hypot(x - first.x, y - first.y) < NEAR;
  if (!again) first = { on, x, y, at: performance.now() };
}
function up({ clientX: x, clientY: y, pointerId }: PointerEvent) { lifted = performance.now(); last = { on: under.get(pointerId) ?? null, x, y }; under.delete(pointerId); }
function cancel({ pointerId }: PointerEvent) { lifted = -Infinity; under.delete(pointerId); } // The touch became a scroll.
/** An iPhone keeps back a tap that comes within a blink of another one, and gives its click to the next finger, wherever that
 * one is. Here the button under that finger gets it. Phones look for a button a little around a finger, so that isn't one. */
function click(event: MouseEvent) {
  const { on, x, y } = last;
  if (!event.detail || performance.now() - lifted > TWICE || thing(event.target as Element) === on || Math.hypot(event.clientX - x, event.clientY - y) < REACH) return;
  event.preventDefault(); event.stopImmediatePropagation();
  if (on?.isConnected && !on.matches(':disabled')) on.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1, clientX: x, clientY: y }));
  last = { on: null, x: NaN, y: NaN }; // One finger, one click.
}
/** Before there is anything to tap: every button here relies on it. */
export function watchFingers(page: Pick<Window, 'addEventListener'> = window) {
  page.addEventListener('pointerdown', down, true); page.addEventListener('pointerup', up, true); page.addEventListener('pointercancel', cancel, true); page.addEventListener('click', click, true);
}
/** The finger that is down now is the second half of a double tap, and what it came for is gone. */
export const stray = () => again && thing(document.elementFromPoint(first.x, first.y)) !== first.on;

/** A tap counts for what was under the finger when it went down. When that has moved or changed
 * before the finger lifts, nothing happens. `order` is anything that changes when the list does. */
export function createPress(order: () => unknown) {
  const born = performance.now();
  let finger: { id: string; order: unknown } | null = null;
  return {
    /** Without a finger that counts, the click counts for nothing either. */
    down(id: string) { finger = stray() || again && born > first.at ? null : { id, order: order() }; },
    /** The touch became a scroll. */
    cancel() { finger = null; },
    /** Keyboards (`detail` 0) and screen readers click without a finger. One that lifted just now went down on something
     * else: Android clicks whatever is there by then. */
    counts(id: string, event: { detail: number }) {
      const at = finger; finger = null;
      return !event.detail || (at ? at.id === id && at.order === order() : performance.now() - lifted > TWICE);
    },
  };
}
export type Press = ReturnType<typeof createPress>;
