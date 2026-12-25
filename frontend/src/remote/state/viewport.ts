import { onScopeDispose, ref, shallowReactive } from 'vue';

/** phone: upright. small: the same, without the height for a list of its own, like a page that is enlarged a lot. side: a
 * phone on its side. tablet, and wide enough for two panes. `letter` is how large plain text is. */
export type Layout = 'phone' | 'small' | 'side' | 'tablet' | 'wide';
export function layoutFor(width: number, height: number, letter = 16): Layout {
  if (height <= 500 && width > height && width >= 520) return 'side';
  return width >= 1000 ? 'wide' : width >= 600 ? 'tablet' : height < letter * (width < letter * 22 ? 36 : 32) ? 'small' : 'phone';
}
const typing = () => document.activeElement instanceof HTMLInputElement && !/^(range|checkbox|radio|button)$/.test(document.activeElement.type);

/** The part of the page people can see. On phones the keyboard covers the page instead of shrinking
 * it, so only `visualViewport` knows. The layout stays as it was while someone types, or the field could be somewhere else in it. */
export function useViewport() {
  const view = window.visualViewport, size = shallowReactive({ width: innerWidth, height: innerHeight, top: 0 });
  const keyboard = ref(false), layout = ref<Layout>('phone');
  let full = 0, width = 0, moved = -Infinity, timer: ReturnType<typeof setTimeout> | undefined;
  const again = (ms: number) => { clearTimeout(timer); timer = setTimeout(measure, ms); };
  function measure() {
    if (view && view.scale > 1.01) return; // Zoomed in: the page stays where it is, and the person looks around in it.
    const height = view?.height ?? innerHeight, turned = width !== innerWidth;
    if (turned) { width = innerWidth; full = typing() ? innerHeight : 0; }
    // A keyboard takes a moment to go away. Until then there is no room for the rest of the page.
    const leaves = !typing() && full - height > 120 && performance.now() - moved < 600;
    if (!leaves) full = typing() ? Math.max(full, height) : height; else again(600);
    keyboard.value = leaves && keyboard.value || typing() && (full - height > 120 || height < 260);
    Object.assign(size, { width, height, top: view?.offsetTop ?? 0 });
    if (turned ? !keyboard.value : !typing() && !leaves) layout.value = layoutFor(width, height, parseFloat(getComputedStyle(document.documentElement).fontSize));
  }
  /** A tap takes the focus out of the field first, and only then does the browser look what it was on. So nothing moves in
   * that moment. The keyboard reports itself, right away, when it comes or goes. */
  function focus() { moved = performance.now(); again(100); }
  const events: [EventTarget, string, () => void][] = [[window, 'resize', measure], [document, 'focusin', focus], [document, 'focusout', focus], ...(view ? [[view, 'resize', measure], [view, 'scroll', measure]] as [EventTarget, string, () => void][] : [])];
  for (const [target, name, run] of events) target.addEventListener(name, run);
  onScopeDispose(() => { clearTimeout(timer); for (const [target, name, run] of events) target.removeEventListener(name, run); });
  measure();
  return { size, keyboard, layout };
}
