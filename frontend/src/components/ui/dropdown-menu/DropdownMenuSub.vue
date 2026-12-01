<script setup lang="ts">
import type { DropdownMenuSubEmits, DropdownMenuSubProps } from 'reka-ui'
import { ref, watch } from 'vue'
import { useOverlayLayer } from '@/composables/useOverlayLayer'
import { provideDropdownSubLayer } from './layer-context'
import {
  DropdownMenuSub,
  useForwardPropsEmits,
} from 'reka-ui'

const props = defineProps<DropdownMenuSubProps>()
const emits = defineEmits<DropdownMenuSubEmits>()

const forwarded = useForwardPropsEmits(props, emits)
const open = ref(props.open ?? props.defaultOpen ?? false)
watch(() => props.open, value => { if (value !== undefined) open.value = value }, { flush: 'sync' })
function updateOpen(value: boolean) { open.value = value; emits('update:open', value) }
provideDropdownSubLayer(useOverlayLayer(() => open.value))
</script>

<template>
  <DropdownMenuSub v-slot="slotProps" data-slot="dropdown-menu-sub" v-bind="{ ...forwarded, 'onUpdate:open': updateOpen }">
    <slot v-bind="slotProps" />
  </DropdownMenuSub>
</template>
