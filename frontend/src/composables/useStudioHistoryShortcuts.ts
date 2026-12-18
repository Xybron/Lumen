import { onBeforeUnmount, onMounted } from 'vue';
import { useStudioStore } from '@/stores/studio';
import { useIdentityStore } from '@/stores/identity';
import { useAnimationPreview } from '@/composables/useAnimationPreview';
import { sceneHistoryShortcut, sceneHistorySurfaceBlocked } from '@/lib/studio/scene-shortcuts';

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);

/** ⌘Z / Ctrl+Z undoes this tab's last scene edit while active(); ⌘⇧Z,
 * Ctrl+Shift+Z and Ctrl+Y on Windows redo it. Listens in the capture phase,
 * before layer rows keep their keys to themselves. */
export function useStudioHistoryShortcuts(active: () => boolean) {
  const studio = useStudioStore(), identity = useIdentityStore(), motion = useAnimationPreview();
  function keydown(event: KeyboardEvent) {
    const action = sceneHistoryShortcut(event, mac);
    if (!action || event.defaultPrevented || !active() || !identity.isAuthenticated || !identity.can('*', 'author') || !studio.state) return;
    const target = event.target instanceof Element ? event.target : null;
    // Floating Multiview keeps its keys, as for every other Studio shortcut.
    if (target?.closest('[data-workspace-utility="multiview"]') ||
      sceneHistorySurfaceBlocked(target, document, motion.elapsedMs.value !== null) ||
      document.querySelector('.studio-canvas.is-interacting') ||
      document.fullscreenElement?.classList.contains('monitor-panel')) return;
    // Handled here, so the desktop Edit menu does not also run its native undo.
    event.preventDefault();
    if (!event.repeat) void (action === 'undo' ? studio.undo() : studio.redo()).catch(() => {});
  }
  onMounted(() => window.addEventListener('keydown', keydown, true));
  onBeforeUnmount(() => window.removeEventListener('keydown', keydown, true));
}
