import { computed, type ComputedRef } from 'vue';
import { useEventListener } from '@vueuse/core';
import { arrowStep } from '@/lib/keyboard-scope';
import { useContentStore } from '@/stores/content';

/** Whether Up and Down put the previous or next verse, part or slide live. A station
 * setting that starts off; Settings → Data & defaults switches it. A page that steps
 * passes how; without it this only tells, for hints. */
export function useLiveArrowKeys(page?: { enabled: () => boolean; step: (direction: 1 | -1) => void }): ComputedRef<boolean> {
  const content = useContentStore();
  const on = computed(() => content.content.settings.arrowKeysLive === true);
  if (page) useEventListener(window, 'keydown', (event: KeyboardEvent) => {
    const direction = on.value && page.enabled() ? arrowStep(event) : 0;
    if (!direction) return;
    // The page stays put, and a held key goes one step, never through a whole song.
    event.preventDefault();
    if (event.repeat) return;
    // A focus ring left on the row clicked first would read as a second Live mark.
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    page.step(direction);
  });
  return on;
}
