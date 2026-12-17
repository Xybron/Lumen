import type { InjectionKey, Ref } from 'vue';

/** Scene posters lay out at 1920×1080 and are scaled down as a whole, so text
 * is shaped at its real design size. System fonts change their spacing with
 * size (optical sizing), so laying out at a thumbnail's few pixels would wrap
 * lines differently from Program. Children that rasterize (timer canvases)
 * read this to size their backing store for what is actually on screen. */
export const POSTER_SCALE: InjectionKey<Readonly<Ref<number>>> = Symbol('lumen.posterScale');
export const POSTER_WIDTH = 1920;

// One observer for every poster on the page; callbacks fire only on resize.
const callbacks = new WeakMap<Element, (width: number) => void>();
let observer: ResizeObserver | null = null;
export function observePosterWidth(element: Element, callback: (width: number) => void) {
  observer ??= new ResizeObserver(entries => { for (const entry of entries) callbacks.get(entry.target)?.(entry.contentRect.width); });
  callbacks.set(element, callback);
  observer.observe(element);
  return () => { observer?.unobserve(element); callbacks.delete(element); };
}
