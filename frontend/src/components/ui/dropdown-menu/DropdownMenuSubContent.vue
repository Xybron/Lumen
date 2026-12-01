<script setup lang="ts">
import type { DropdownMenuSubContentEmits, DropdownMenuSubContentProps } from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import { reactiveOmit } from '@vueuse/core'
import {
  DropdownMenuSubContent,
  useForwardPropsEmits,
} from 'reka-ui'
import { cn } from '@/lib/utils'
import { preserveSubmenuPointerFocus } from '@/lib/menu-pointer'
import { injectDropdownSubLayer } from './layer-context'

const props = defineProps<DropdownMenuSubContentProps & { class?: HTMLAttributes['class'] }>()
const emits = defineEmits<DropdownMenuSubContentEmits>()

const delegatedProps = reactiveOmit(props, 'class')

const forwarded = useForwardPropsEmits(delegatedProps, emits)
const { zIndex, covered } = injectDropdownSubLayer()
</script>

<template>
  <DropdownMenuSubContent
    data-slot="dropdown-menu-sub-content"
    @pointerleave.capture="preserveSubmenuPointerFocus"
    v-bind="forwarded"
    :prioritize-position="true"
    sticky="always"
    :style="{ zIndex, maxWidth: 'calc(100vw - 24px)', maxHeight: 'var(--reka-dropdown-menu-content-available-height)', overflowY: 'auto' }"
    :inert="covered || undefined"
    :aria-hidden="covered ? true : undefined"
    :class="cn('panel text-textprimary data-open:animate-in data-closed:animate-out data-closed:fade-out-0 data-open:fade-in-0 data-closed:zoom-out-95 data-open:zoom-in-95 data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 min-w-[96px] p-1 duration-100 z-50 origin-(--reka-dropdown-menu-content-transform-origin) overflow-hidden', props.class)"
  >
    <slot />
  </DropdownMenuSubContent>
</template>
