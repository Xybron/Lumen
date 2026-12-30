import { computed, ref } from 'vue';
import { changeLook, settableTexts, type SlideTextTarget } from '@/lib/slide-text';
import type { Item } from '@/types';

/** Which text of a slide the settings change, and the slide with a font that is only being looked at. */
export function useSlideText(item: () => Item | null | undefined, prayerLabel: () => string | undefined = () => undefined) {
  const chosen = ref<SlideTextTarget>('all'), tried = ref<string | null>(null);
  /** A chosen text can disappear while someone types. */
  const target = computed<SlideTextTarget>(() => {
    const slide = item();
    return slide && settableTexts(slide, prayerLabel()).some(text => text.role === chosen.value) ? chosen.value : 'all';
  });
  const shown = computed(() => {
    const slide = item();
    return slide && tried.value ? { ...slide, typography: changeLook(slide, target.value, { fontFamily: tried.value }, prayerLabel()) } : slide;
  });
  function reset() { chosen.value = 'all'; tried.value = null; }
  return { chosen, tried, target, shown, reset };
}
