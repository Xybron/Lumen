import { nextTick } from 'vue';
import { useShortcuts } from '@/lib/keyboard';
import { useLiveArrowKeys } from '@/composables/useLiveArrowKeys';
import { usePlaybackStore } from '@/stores/playback';

// Operator keyboard shortcuts for the focused channel, scoped through the
// playback shim (which targets the focused engine and enforces read-only).
// ? opens the app-wide Keyboard shortcuts list (KeyboardShortcutsDialog).
export function useChannelKeyboard(opts: { enabled?: () => boolean } = {}) {
  const playback = usePlaybackStore();
  const handlers = {
    Space: () => playback.toggle(),
    ArrowRight: () => playback.goNext(),
    Enter: () => playback.goNext(),
    ArrowLeft: () => playback.goPrev(),
    M: () => playback.toggleMode(),
    B: () => playback.toggleBlank(),
    L: () => playback.toggleBlank(),
    ...Object.fromEntries(
      Array.from({ length: 9 }, (_, i) => [String(i + 1), () => playback.jumpTo(i)]),
    ),
  };
  useShortcuts(Object.fromEntries(Object.entries(handlers).map(([key, handler]) => [key, () => { if (opts.enabled?.() !== false) handler(); }])));
  useLiveArrowKeys({
    enabled: () => opts.enabled?.() !== false && !!playback.current && !playback.readOnly,
    step: async direction => {
      if (direction === 1) playback.goNext(); else playback.goPrev();
      await nextTick();
      document.querySelector('.presentation-slide-list [aria-current="true"]')?.scrollIntoView({ block: 'nearest' });
    },
  });
}
