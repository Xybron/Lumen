<script setup lang="ts">
import type { DropdownMenuContentEmits, DropdownMenuContentProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import { reactiveOmit } from '@vueuse/core'
import {
  DropdownMenuContent,
  DropdownMenuPortal,
  useForwardPropsEmits,
  injectDropdownMenuRootContext,
} from 'reka-ui'
import { cn } from '@/lib/utils'
import { preserveSubmenuPointerFocus } from '@/lib/menu-pointer'
import { useOverlayLayer } from '@/composables/useOverlayLayer'

defineOptions({
  inheritAttrs: false,
})

const props = withDefaults(
  defineProps<DropdownMenuContentProps & { class?: HTMLAttributes['class'] }>(),
  {
    align: 'start',
    sideOffset: 4,
    collisionPadding: 12,
  },
)
const emits = defineEmits<DropdownMenuContentEmits>()

const delegatedProps = reactiveOmit(props, 'class')

const forwarded = useForwardPropsEmits(delegatedProps, emits)
const context = injectDropdownMenuRootContext()
const { zIndex, covered } = useOverlayLayer(() => context.open.value)
function closeAutoFocus(event: Event) {
  if (covered.value) event.preventDefault()
  emits('closeAutoFocus', event)
}
</script>

<template>
  <DropdownMenuPortal>
    <DropdownMenuContent
      data-slot="dropdown-menu-content"
      @pointerleave.capture="preserveSubmenuPointerFocus"
      v-bind="{ ...$attrs, ...forwarded, onCloseAutoFocus: closeAutoFocus }"
      :style="{ zIndex, maxWidth: 'calc(100vw - 24px)' }"
      :inert="covered || undefined"
      :aria-hidden="covered ? true : undefined"
      :class="cn('data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:zoom-out-95 data-open:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 panel text-textprimary min-w-32 p-1 duration-100 z-50 max-h-(--reka-dropdown-menu-content-available-height) w-(--reka-dropdown-menu-trigger-width) origin-(--reka-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto data-[state=closed]:overflow-hidden', props.class)"
    >
      <slot />
    </DropdownMenuContent>
  </DropdownMenuPortal>
</template>
