import { onScopeDispose, ref, shallowRef, watch } from 'vue';
import { useResizeObserver } from '@vueuse/core';
import type { WorkflowCard, WorkflowFlow } from '../../../shared/workflows';
import { boundsOf, fitView, intoView, ZOOM, zoomAt, type Box, type Point, type View } from '@/lib/workflow-geometry';
import { workspaceDockElement, workspaceStrip } from './useWorkspaceDock';

/** From here on there is room for the list on the left and the screens on the right. */
export const WIDE = 960;
const GLIDE_MS = 240, GAP = 24;

/** What of the canvas is in view. Moving it is written straight to the page, so that no card has to be drawn again. */
export function useWorkflowView(flow: () => WorkflowFlow | null) {
  const stage = shallowRef<HTMLElement>(), world = shallowRef<HTMLElement>(), /** The small screens of a run. */ screens = shallowRef<HTMLElement>();
  const view = shallowRef<View>({ x: 0, y: 0, z: 1 }), gliding = ref(false);
  /** Someone moved it. Until then it shows what there is by itself. */
  const moved = ref(false);
  let glide: ReturnType<typeof setTimeout> | undefined;

  watch([view, world, stage], () => {
    const { x, y, z } = view.value, gap = GAP * z * (z < .55 ? 2 : 1);
    if (world.value) world.value.style.transform = `translate(${x}px, ${y}px) scale(${z})`;
    if (stage.value) { stage.value.style.backgroundSize = `${gap}px ${gap}px`; stage.value.style.backgroundPosition = `${x}px ${y}px`; }
  }, { flush: 'sync' });
  function go(next: View, smooth = false) {
    clearTimeout(glide);
    gliding.value = smooth && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (world.value) world.value.style.transition = gliding.value ? `transform ${GLIDE_MS}ms cubic-bezier(.2,.7,.2,1)` : '';
    view.value = next;
    if (gliding.value) glide = setTimeout(() => { gliding.value = false; if (world.value) world.value.style.transition = ''; }, GLIDE_MS + 20);
  }

  /** The part that nothing floats over. */
  function area(): Box {
    const box = stage.value!.getBoundingClientRect(), beside = innerWidth >= WIDE, show = screens.value?.getBoundingClientRect(), dock = workspaceDockElement.value?.getBoundingClientRect();
    const low = [dock?.width ? dock.top : Infinity, workspaceStrip.value?.top ?? Infinity].filter(top => top > box.top + box.height / 2).map(top => top - box.top - 16);
    return { left: 20, top: !show ? innerWidth < 620 ? 124 : 74 : beside ? GAP : show.bottom - box.top + 16, right: box.width - (show && beside ? 240 : 26), bottom: Math.max(200, Math.min(box.height - GAP, ...low)) };
  }
  const middle = () => { const { left, top, right, bottom } = area(); return { x: (left + right) / 2, y: (top + bottom) / 2 }; };
  /** Everything, or with `least` only as small as that: then it begins at the first card. */
  function fit(smooth = true, least = .3) { const now = flow(); if (stage.value && now) { go(fitView(boundsOf(now), area(), least), smooth); moved.value = false; } }
  const readable = (smooth = true) => fit(smooth, ZOOM.readable);
  function zoom(by: number, at: Point = middle(), smooth = false) { moved.value = true; go(zoomAt(view.value, by, at), smooth); }
  function move(x: number, y: number) { moved.value = true; go({ ...view.value, x, y }); }
  function reveal(card: WorkflowCard) { const { x, y, z } = view.value, by = intoView(view.value, card, area()); if (by.x || by.y) go({ x: x + by.x, y: y + by.y, z }, true); }
  /** A point of the page on the canvas. */
  const inside = ({ x, y }: Point): Point => ({ x: (x - view.value.x) / view.value.z, y: (y - view.value.y) / view.value.z });

  useResizeObserver(stage, () => { if (!moved.value) readable(false); });
  onScopeDispose(() => clearTimeout(glide));
  return { stage, world, screens, view, gliding, moved, go, fit, readable, zoom, move, reveal, inside, middle, area };
}
export type WorkflowView = ReturnType<typeof useWorkflowView>;
