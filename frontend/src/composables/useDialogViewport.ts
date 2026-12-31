import { computed, ref, watch } from 'vue';
import { workspaceDockElement, workspaceDockVisible, workspaceStrip } from './useWorkspaceDock';

/** Measure in CSS pixels so browser/Electron zoom and live window resizing use
 * the same bounds. Reserve the dock's normal bottom lane, not its draggable
 * position: moving a utility must never resize or flip an open editor. The strip
 * of a running workflow is above the dock, or in the top bar of a page without
 * one. A panel that made room for it keeps it until it closes: it moves once. */
export function useDialogViewport(active: () => boolean, avoidDock: () => boolean) {
  const viewport = ref({ width: window.innerWidth, height: window.innerHeight, top: 12, bottom: window.innerHeight - 12 });
  let above = 0, below = 0;
  watch([active, avoidDock, workspaceDockVisible, workspaceDockElement, workspaceStrip], ([open, reserve, dockVisible, dock, strip], [was], cleanup) => {
    if (!open) return;
    if (!was) above = below = 0;
    let frame = 0;
    const measure = () => {
      const width = window.innerWidth, height = window.innerHeight;
      let bottom = height - 12;
      const rect = reserve && dockVisible ? dock?.getBoundingClientRect() : null;
      if (dock && rect && rect.width > 0 && rect.height > 0) {
        const inset = dock.classList.contains('dock-above-status')
          ? (parseFloat(getComputedStyle(dock).getPropertyValue('--studio-footer-height')) || 44) + 12
          : width < 768 ? 20 : 44;
        bottom = height - inset - rect.height - 12;
        if (strip) below = Math.max(below, strip.bottom - strip.top + 8);
      } else if (reserve && strip) {
        if (strip.top < height / 2) above = Math.max(above, strip.bottom - 4);
        else below = Math.max(below, height - strip.top - 4);
      }
      const top = 12 + above;
      bottom = Math.max(top + 80, bottom - below);
      const previous = viewport.value;
      if (previous.width !== width || previous.height !== height || previous.top !== top || previous.bottom !== bottom)
        viewport.value = { width, height, top, bottom };
    };
    const schedule = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(measure); };
    const resize = new ResizeObserver(schedule), mutation = new MutationObserver(schedule);
    if (dock) { resize.observe(dock); mutation.observe(dock, { attributes: true, attributeFilter: ['style', 'class'] }); }
    window.addEventListener('resize', schedule);
    window.visualViewport?.addEventListener('resize', schedule);
    measure(); schedule();
    cleanup(() => {
      resize.disconnect(); mutation.disconnect(); cancelAnimationFrame(frame);
      window.removeEventListener('resize', schedule);
      window.visualViewport?.removeEventListener('resize', schedule);
    });
  // Measure before the panel renders. Its first frame must already clear the
  // dock: a later fix-up animates top and max-height (the panel's duration
  // class times every transition) and can stall under the dock in a hidden or
  // busy window. The dock is fixed, so its rect is the same in any host.
  }, { immediate: true, flush: 'pre' });
  return computed(() => ({ ...viewport.value, availableHeight: Math.max(80, viewport.value.bottom - viewport.value.top) }));
}
