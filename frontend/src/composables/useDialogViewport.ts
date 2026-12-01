import { computed, ref, watch } from 'vue';
import { workspaceDockElement } from './useWorkspaceDock';

/** Measure in CSS pixels so browser/Electron zoom and live window resizing use
 * the same bounds. The dock keeps its saved position; the dialog uses the
 * larger clear area above or below it. No user layout preferences are changed. */
export function useDialogViewport(active: () => boolean, avoidDock: () => boolean) {
  const viewport = ref({ width: window.innerWidth, height: window.innerHeight, top: 12, bottom: window.innerHeight - 12 });
  watch([active, avoidDock, workspaceDockElement], ([open, reserveDock, dock], _, cleanup) => {
    if (!open) return;
    let frame = 0;
    const measure = () => {
      const width = window.innerWidth, height = window.innerHeight;
      let top = 12, bottom = height - 12;
      const rect = reserveDock ? dock?.getBoundingClientRect() : null;
      if (rect && rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < height) {
        const above = Math.max(top, rect.top - 12), below = Math.min(bottom, rect.bottom + 12);
        if (above - top >= bottom - below) bottom = above;
        else top = below;
      }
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
  }, { immediate: true, flush: 'post' });
  return computed(() => ({ ...viewport.value, availableHeight: Math.max(80, viewport.value.bottom - viewport.value.top) }));
}
