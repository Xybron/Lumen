import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type CSSProperties } from 'vue';

type Point = { x: number; y: number };
interface FloatingDockOptions {
  legacyStorageKeys: string[];
  bottomInset: () => number;
  horizontalInsets?: () => { left: number; right: number };
}

const STORAGE_KEY = 'lumen.toolbar.v1';
// Survive route changes even when browser storage is unavailable.
const position = ref<Point | null>(null);
const collapsed = ref(false);
/** The window that `position` was chosen in. */
let placedIn: { width: number; height: number } | null = null;
let preferencesLoaded = false;

const windowSize = () => ({ width: window.innerWidth, height: window.innerHeight });
function saveLayout() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...position.value, ...(position.value ? placedIn : null), collapsed: collapsed.value })); } catch { /* Optional preference. */ }
}

function loadLayout(legacyStorageKeys: string[]) {
  if (preferencesLoaded) return;
  preferencesLoaded = true;
  for (const key of [STORAGE_KEY, ...legacyStorageKeys]) {
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
      if (!saved || typeof saved !== 'object' || typeof saved.collapsed !== 'boolean') continue;
      const hasPosition = Number.isFinite(saved.x) && Number.isFinite(saved.y);
      if (!hasPosition && (saved.x !== undefined || saved.y !== undefined)) continue;
      collapsed.value = saved.collapsed;
      position.value = hasPosition ? { x: saved.x, y: saved.y } : null;
      placedIn = hasPosition && saved.width > 0 && saved.height > 0 ? { width: saved.width, height: saved.height } : null;
      if (key !== STORAGE_KEY) saveLayout();
      break;
    } catch { /* Ignore malformed or unavailable preferences. */ }
  }
}

/** Operator-only layout: never changes a scene or a public output. */
export function useFloatingDock({ legacyStorageKeys, bottomInset, horizontalInsets }: FloatingDockOptions) {
  const element = ref<HTMLElement | null>(null);
  const dragging = ref(false);
  let drag: { pointerId: number; target: HTMLElement; start: Point; origin: Point; previous: Point | null } | null = null;
  let observer: ResizeObserver | undefined;
  let resizeFrame = 0;
  let mounted = false;

  loadLayout(legacyStorageKeys);

  function insets() {
    const raw = horizontalInsets?.();
    return { left: Math.max(0, raw?.left ?? 0), right: Math.max(0, raw?.right ?? 0) };
  }

  const style = computed<CSSProperties>(() => {
    const { left, right } = insets();
    if (position.value) {
      return {
        left: `${position.value.x}px`, top: `${position.value.y}px`, bottom: 'auto',
        transform: 'none', translate: 'none',
        ...(left || right ? { maxWidth: `calc(100vw - ${left + right + 24}px)` } : {}),
      };
    }
    if (left || right) {
      return {
        left: `calc(50% + ${(left - right) / 2}px)`,
        maxWidth: `calc(100vw - ${left + right + 24}px)`,
      };
    }
    return {};
  });

  function bounded(point: Point): Point {
    const rect = element.value?.getBoundingClientRect();
    const { left, right } = insets();
    const minX = left + 12;
    const maxX = Math.max(minX, window.innerWidth - right - (rect?.width ?? 0) - 12);
    return {
      x: Math.max(minX, Math.min(point.x, maxX)),
      y: Math.max(12, Math.min(point.y, window.innerHeight - (rect?.height ?? 0) - bottomInset())),
    };
  }
  /** The same place in a window of another size: beside the same part of it, and in the lower half as far from the bottom.
   * With its distance from the top alone the dock stays behind in fullscreen, in front of a dialog's buttons. */
  function followed(point: Point): Point {
    const now = windowSize(), before = placedIn ?? now;
    if (now.width === before.width && now.height === before.height) return point;
    const half = (element.value?.getBoundingClientRect().width ?? 0) / 2;
    return {
      x: (point.x + half) * now.width / before.width - half,
      y: point.y > before.height / 2 ? point.y + now.height - before.height : point.y,
    };
  }
  function place(point: Point) { position.value = bounded(point); placedIn = windowSize(); }
  function fit() {
    if (position.value && !drag) { place(followed(position.value)); saveLayout(); }
  }
  function scheduleFit() {
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(fit);
  }
  function begin(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0 || drag || !element.value) return;
    event.preventDefault();
    const target = event.currentTarget as HTMLElement;
    const rect = element.value.getBoundingClientRect();
    target.focus({ preventScroll: true });
    target.setPointerCapture(event.pointerId);
    drag = { pointerId: event.pointerId, target, start: { x: event.clientX, y: event.clientY }, origin: { x: rect.left, y: rect.top }, previous: position.value };
    dragging.value = true;
  }
  function move(event: PointerEvent) {
    if (!drag || event.pointerId !== drag.pointerId) return;
    place({ x: drag.origin.x + event.clientX - drag.start.x, y: drag.origin.y + event.clientY - drag.start.y });
  }
  function finish(event?: PointerEvent, cancel = false) {
    if (!drag || (event && event.pointerId !== drag.pointerId)) return;
    const current = drag;
    drag = null;
    dragging.value = false;
    if (cancel) position.value = current.previous;
    if (current.target.hasPointerCapture(current.pointerId)) current.target.releasePointerCapture(current.pointerId);
    fit();
    saveLayout();
  }
  function cancel(event?: PointerEvent) { finish(event, true); }
  function reset() { finish(undefined, true); position.value = null; saveLayout(); }
  function keyboard(event: KeyboardEvent) {
    if (event.key === 'Escape' && drag) { event.preventDefault(); event.stopPropagation(); cancel(); return; }
    if (event.key === 'Home') { event.preventDefault(); reset(); return; }
    const directions: Record<string, Point> = { ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 }, ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 } };
    const direction = directions[event.key], rect = element.value?.getBoundingClientRect();
    if (!direction || !rect || drag) return;
    event.preventDefault(); event.stopPropagation();
    const step = event.shiftKey ? 40 : 10;
    place({ x: rect.left + direction.x * step, y: rect.top + direction.y * step });
    saveLayout();
  }
  function escape(event: KeyboardEvent) { if (event.key === 'Escape' && drag) keyboard(event); }
  watch(collapsed, async () => { saveLayout(); await nextTick(); if (mounted) fit(); });
  onMounted(() => {
    mounted = true;
    fit();
    observer = new ResizeObserver(scheduleFit);
    if (element.value) observer.observe(element.value);
    window.addEventListener('resize', scheduleFit);
    window.addEventListener('keydown', escape);
  });
  onBeforeUnmount(() => {
    finish();
    // A centered/reset dock still needs a concrete anchor when its label changes
    // in the next workspace. Preserve its on-screen position before removal.
    const rect = element.value?.getBoundingClientRect();
    if (rect) { position.value = { x: rect.left, y: rect.top }; placedIn = windowSize(); }
    saveLayout();
    mounted = false;
    observer?.disconnect(); cancelAnimationFrame(resizeFrame);
    window.removeEventListener('resize', scheduleFit);
    window.removeEventListener('keydown', escape);
  });
  return { element, style, collapsed, dragging, begin, move, finish, cancel, reset, keyboard, refresh: scheduleFit };
}
