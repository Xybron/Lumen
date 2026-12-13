import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch, type CSSProperties } from 'vue';
import {
  DEFAULT_DOCK_WIDTH,
  MIN_DOCK_VIEWPORT_WIDTH,
  detectMultiviewDockEdge,
  fitMultiviewDockWidth,
  fitMultiviewWindow,
  readMultiviewDockMode,
  type MultiviewDockMode,
  type MultiviewWindowBox,
} from '@/lib/studio/multiview-window';
import { workspaceDockTarget } from '@/composables/useWorkspaceDock';

const storageKey = 'lumen.multiview.v1';
interface MultiviewPreferences {
  open: boolean;
  box: Partial<MultiviewWindowBox> | null;
  dock: MultiviewDockMode;
  dockWidth: number;
}
function readPreferences(): MultiviewPreferences {
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? 'null');
    if (saved && typeof saved === 'object') {
      return {
        open: saved.open === true,
        box: saved.box ?? null,
        dock: readMultiviewDockMode(saved.dock),
        dockWidth: typeof saved.dockWidth === 'number' && Number.isFinite(saved.dockWidth) ? saved.dockWidth : DEFAULT_DOCK_WIDTH,
      };
    }
  } catch { /* Optional operator preference. */ }
  return { open: false, box: null, dock: 'float', dockWidth: DEFAULT_DOCK_WIDTH };
}
const saved = readPreferences();
const open = ref(saved.open);
const box = ref<Partial<MultiviewWindowBox> | null>(saved.box);
const dock = ref<MultiviewDockMode>(saved.dock);
const dockWidth = ref(saved.dockWidth);
const dockEligible = ref(false);
const workspaceTop = ref(76);
const updateBannerHeight = ref(0);
const fullscreen = ref(false);
const viewportWidth = ref(typeof window !== 'undefined' ? window.innerWidth : 1440);
const viewportHeight = ref(typeof window !== 'undefined' ? window.innerHeight : 900);

function syncViewport() {
  if (typeof window === 'undefined') return;
  viewportWidth.value = window.innerWidth;
  viewportHeight.value = window.innerHeight;
}
if (typeof window !== 'undefined') window.addEventListener('resize', syncViewport);

function persist() {
  try {
    localStorage.setItem(storageKey, JSON.stringify({
      open: open.value,
      box: box.value,
      dock: dock.value,
      dockWidth: dockWidth.value,
    }));
  } catch { /* Private browsing. */ }
}
watch([open, box, dock, dockWidth], persist, { deep: true });

const canDock = computed(() => dockEligible.value && viewportWidth.value >= MIN_DOCK_VIEWPORT_WIDTH && !fullscreen.value);
const activeDock = computed<'left' | 'right' | null>(() => open.value && canDock.value && dock.value !== 'float' ? dock.value : null);
const activeDockWidth = computed(() => activeDock.value ? fitMultiviewDockWidth(dockWidth.value, viewportWidth.value) : 0);
const previewDockWidth = computed(() => fitMultiviewDockWidth(dockWidth.value, viewportWidth.value));
const dockInsets = computed(() => ({
  left: activeDock.value === 'left' ? activeDockWidth.value : 0,
  right: activeDock.value === 'right' ? activeDockWidth.value : 0,
}));
const dockTop = computed(() => workspaceDockTarget.value !== 'body'
  ? Math.max(0, updateBannerHeight.value)
  : Math.max(0, workspaceTop.value));

function setDock(mode: MultiviewDockMode) {
  dock.value = mode;
  persist();
}
function setDockWidth(width: number) {
  dockWidth.value = fitMultiviewDockWidth(width, viewportWidth.value);
  persist();
}

/** One overlay state across all operator workspaces. */
export function useMultiview() {
  return {
    open,
    dock,
    dockWidth,
    canDock,
    activeDock,
    activeDockWidth,
    previewDockWidth,
    dockInsets,
    dockTop,
    show: () => { open.value = true; },
    collapse: () => { open.value = false; },
    toggle: () => { open.value = !open.value; },
    setDock,
    setDockWidth,
    setDockEligible: (eligible: boolean) => { dockEligible.value = eligible; },
    setWorkspaceTop: (top: number) => { if (Number.isFinite(top) && top >= 0) workspaceTop.value = Math.round(top); },
    setUpdateBannerHeight: (height: number) => { if (Number.isFinite(height) && height >= 0) updateBannerHeight.value = Math.round(height); },
    setFullscreen: (value: boolean) => { fullscreen.value = value; },
  };
}

export function useMultiviewWindow() {
  const element = ref<HTMLElement | null>(null);
  const dragging = ref(false);
  const resizing = ref(false);
  const dockResizing = ref(false);
  const dropTarget = ref<'left' | 'right' | null>(null);

  type DragState = {
    id: number;
    target: HTMLElement;
    kind: 'move' | 'resize' | 'dock-resize';
    x: number;
    y: number;
    origin: MultiviewWindowBox;
    preDockBox: Partial<MultiviewWindowBox> | null;
    originDock: MultiviewDockMode;
    originDockWidth: number;
    detached: boolean;
    pointerOffsetX: number;
    pointerOffsetY: number;
  };
  let pointer: DragState | null = null;

  function fit() {
    syncViewport();
    box.value = fitMultiviewWindow(box.value, viewportWidth.value, viewportHeight.value);
  }

  const style = computed<CSSProperties>(() => {
    if (activeDock.value === 'left') {
      return { left: '0px', right: 'auto', top: `${dockTop.value}px`, bottom: '0px', width: `${activeDockWidth.value}px`, height: 'auto' };
    }
    if (activeDock.value === 'right') {
      return { right: '0px', left: 'auto', top: `${dockTop.value}px`, bottom: '0px', width: `${activeDockWidth.value}px`, height: 'auto' };
    }
    const fitted = fitMultiviewWindow(box.value, viewportWidth.value, viewportHeight.value);
    return { left: `${fitted.x}px`, top: `${fitted.y}px`, width: `${fitted.width}px`, height: `${fitted.height}px` };
  });

  function begin(event: PointerEvent, kind: 'move' | 'resize' | 'dock-resize' = 'move') {
    if (!event.isPrimary || event.button !== 0 || pointer) return;
    event.preventDefault();
    syncViewport();
    const target = event.currentTarget as HTMLElement;
    target.focus({ preventScroll: true });
    target.setPointerCapture(event.pointerId);
    const currentBox = fitMultiviewWindow(box.value, viewportWidth.value, viewportHeight.value);
    const rect = element.value?.getBoundingClientRect();
    const currentlyDocked = activeDock.value !== null;
    pointer = {
      id: event.pointerId,
      target,
      kind,
      x: event.clientX,
      y: event.clientY,
      origin: currentBox,
      preDockBox: box.value ? { ...box.value } : null,
      originDock: dock.value,
      originDockWidth: fitMultiviewDockWidth(dockWidth.value, viewportWidth.value),
      detached: kind !== 'move' || !currentlyDocked,
      pointerOffsetX: rect ? Math.max(12, event.clientX - rect.left) : 48,
      pointerOffsetY: rect ? Math.max(8, Math.min(32, event.clientY - rect.top)) : 20,
    };
    dragging.value = kind === 'move';
    resizing.value = kind === 'resize';
    dockResizing.value = kind === 'dock-resize';
    dropTarget.value = null;
  }

  function move(event: PointerEvent) {
    if (!pointer || event.pointerId !== pointer.id) return;
    const dx = event.clientX - pointer.x;
    const dy = event.clientY - pointer.y;

    if (pointer.kind === 'dock-resize') {
      const signedDx = pointer.originDock === 'right' ? -dx : dx;
      dockWidth.value = fitMultiviewDockWidth(pointer.originDockWidth + signedDx, viewportWidth.value);
      return;
    }

    if (pointer.kind === 'move' && !pointer.detached) {
      if (Math.hypot(dx, dy) < 20) return;
      pointer.detached = true;
      dock.value = 'float';
      const grabX = Math.min(pointer.pointerOffsetX, Math.round(pointer.origin.width * 0.5));
      const nextOrigin = fitMultiviewWindow(
        { ...pointer.origin, x: event.clientX - grabX, y: event.clientY - pointer.pointerOffsetY },
        viewportWidth.value,
        viewportHeight.value,
      );
      pointer.origin = nextOrigin;
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      box.value = nextOrigin;
      dropTarget.value = detectMultiviewDockEdge(event.clientX, viewportWidth.value, canDock.value);
      return;
    }

    if (pointer.kind === 'move') {
      box.value = fitMultiviewWindow(
        { ...pointer.origin, x: pointer.origin.x + dx, y: pointer.origin.y + dy },
        viewportWidth.value,
        viewportHeight.value,
      );
      dropTarget.value = detectMultiviewDockEdge(event.clientX, viewportWidth.value, canDock.value);
      return;
    }

    box.value = fitMultiviewWindow(
      { ...pointer.origin, width: pointer.origin.width + dx, height: pointer.origin.height + dy },
      viewportWidth.value,
      viewportHeight.value,
    );
  }

  function finish(event?: PointerEvent, cancelled = false) {
    if (!pointer || (event && event.pointerId !== pointer.id)) return;
    const active = pointer;
    const pendingDrop = dropTarget.value;
    pointer = null;
    dropTarget.value = null;
    if (cancelled) {
      box.value = active.origin;
      dock.value = active.originDock;
      dockWidth.value = active.originDockWidth;
    } else if (active.kind === 'move' && pendingDrop && canDock.value) {
      // Preserve the operator's comfortable floating box so detaching later
      // doesn't snap awkwardly to the screen edge.
      box.value = active.preDockBox ?? active.origin;
      dock.value = pendingDrop;
    }
    dragging.value = false;
    resizing.value = false;
    dockResizing.value = false;
    if (active.target.hasPointerCapture(active.id)) active.target.releasePointerCapture(active.id);
    fit();
    persist();
  }

  function cancel(event?: PointerEvent) { finish(event, true); }

  function reset() {
    finish(undefined, true);
    box.value = null;
    dock.value = 'float';
    dockWidth.value = DEFAULT_DOCK_WIDTH;
    fit();
    persist();
  }

  function keyboard(event: KeyboardEvent, resize = false) {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'Home') { event.preventDefault(); event.stopPropagation(); reset(); return; }
    if (activeDock.value) return;
    const arrows: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const direction = arrows[event.key];
    if (!direction) return;
    event.preventDefault();
    event.stopPropagation();
    const fitted = fitMultiviewWindow(box.value, viewportWidth.value, viewportHeight.value);
    const step = event.shiftKey ? 40 : 10;
    box.value = fitMultiviewWindow(resize
      ? { ...fitted, width: fitted.width + direction[0] * step, height: fitted.height + direction[1] * step }
      : { ...fitted, x: fitted.x + direction[0] * step, y: fitted.y + direction[1] * step }, viewportWidth.value, viewportHeight.value);
  }

  function dockResizeKeyboard(event: KeyboardEvent) {
    if (event.ctrlKey || event.metaKey || event.altKey || !activeDock.value) return;
    if (event.key === 'Home') { event.preventDefault(); event.stopPropagation(); setDockWidth(DEFAULT_DOCK_WIDTH); return; }
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.shiftKey ? 40 : 16;
    const dir = event.key === 'ArrowRight' ? 1 : -1;
    const signed = activeDock.value === 'right' ? -dir : dir;
    setDockWidth(activeDockWidth.value + signed * step);
  }

  watch(open, async value => {
    if (value) {
      await nextTick();
      fit();
      element.value?.querySelector<HTMLElement>('[data-testid="studio-multiview"]')?.focus({ preventScroll: true });
    }
  });
  onMounted(() => { fit(); window.addEventListener('resize', fit); });
  onBeforeUnmount(() => { finish(); window.removeEventListener('resize', fit); });

  return {
    element,
    style,
    dragging,
    resizing,
    dockResizing,
    dropTarget,
    begin,
    move,
    finish,
    cancel,
    reset,
    keyboard,
    dockResizeKeyboard,
  };
}
