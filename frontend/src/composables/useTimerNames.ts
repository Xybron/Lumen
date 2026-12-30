import { computed } from 'vue';
import type { TimerNames } from '@/lib/timer-actions';
import { useContentStore } from '@/stores/content';
import { useStudioStore } from '@/stores/studio';

/** The scenes, presentations and screens that timers switch, or null while they are still loading. */
export function useTimerNames() {
  const studio = useStudioStore(), content = useContentStore();
  return computed<TimerNames | null>(() => !studio.state || !content.loaded ? null : { scenes: studio.state.scenes, channels: content.channels, outputs: studio.state.outputs });
}
