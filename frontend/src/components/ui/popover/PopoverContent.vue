<script setup lang="ts">
import type { PopoverContentEmits, PopoverContentProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import { reactiveOmit } from '@vueuse/core'
import {
  PopoverContent,
  PopoverPortal,
  useForwardPropsEmits,
  injectPopoverRootContext,
} from 'reka-ui'
import { cn } from '@/lib/utils'
import { useOverlayLayer } from '@/composables/useOverlayLayer'

defineOptions({
  inheritAttrs: false,
})

const props = withDefaults(
  defineProps<PopoverContentProps & { class?: HTMLAttributes['class'] }>(),
  {
    align: 'center',
    sideOffset: 4,
    collisionPadding: 12,
  },
)
const emits = defineEmits<PopoverContentEmits>()

const delegatedProps = reactiveOmit(props, 'class')

const forwarded = useForwardPropsEmits(delegatedProps, emits)
const context = injectPopoverRootContext()
const { zIndex, covered } = useOverlayLayer(() => context.open.value)
function interactOutside(event: PopoverContentEmits['interactOutside'][0]) {
  if (covered.value) event.preventDefault()
  emits('interactOutside', event)
}
function closeAutoFocus(event: Event) {
  if (covered.value) event.preventDefault()
  emits('closeAutoFocus', event)
}
</script>

<template>
  <PopoverPortal>
    <PopoverContent
      data-slot="popover-content"
      v-bind="{ ...$attrs, ...forwarded, onInteractOutside: interactOutside, onCloseAutoFocus: closeAutoFocus }"
      :style="{ zIndex, maxWidth: 'min(calc(100vw - 24px), var(--reka-popover-content-available-width, 100vw))', maxHeight: 'min(calc(100dvh - 24px), var(--reka-popover-content-available-height, 100dvh))' }"
      :inert="covered || undefined"
      :aria-hidden="covered ? true : undefined"
      :class="
        cn(
          'panel text-textprimary data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:zoom-out-95 data-open:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 flex flex-col gap-2.5 p-3 text-sm duration-100 z-50 w-72 origin-(--reka-popover-content-transform-origin) outline-hidden',
          'workspace-popover', props.class,
        )
      "
    >
      <slot />
    </PopoverContent>
  </PopoverPortal>
</template>
