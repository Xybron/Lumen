import { ref, shallowRef, watch } from 'vue';
import type { PopoverContentProps } from 'reka-ui';

/** Where a font or color list opens: beside the panel marked `data-picker-side`, level with the row it
 * belongs to, so the text it changes stays in sight. Without that room it opens at its own button. */
export function usePickerPopover(least: number) {
  const trigger = ref<HTMLElement | null>(null), open = ref(false);
  const place = shallowRef<Pick<PopoverContentProps, 'side' | 'sideOffset' | 'reference'>>({});
  watch(open, value => {
    const button = trigger.value, panel = button?.closest('[data-picker-side]');
    if (!value || !button) return;
    place.value = panel && panel.getBoundingClientRect().left > least + 24 ? { side: 'left', sideOffset: 12, reference: {
      contextElement: button,
      getBoundingClientRect() { const row = button.getBoundingClientRect(), box = panel.getBoundingClientRect(); return new DOMRect(box.left, row.top, box.width, row.height); },
    } } : { side: 'bottom', sideOffset: 6 };
  }, { flush: 'sync' });
  return { trigger, open, place };
}
