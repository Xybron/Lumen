<script setup lang="ts">
import type { DialogRootEmits, DialogRootProps } from 'reka-ui'
import { DialogRoot, useForwardPropsEmits } from 'reka-ui'
import { nextTick } from 'vue'
import { useCachedOverlay } from '@/composables/useCachedOverlay'
import { useWorkspaceNavigationClose } from '@/composables/useWorkspaceDock'

const props = defineProps<DialogRootProps>()
const emits = defineEmits<DialogRootEmits>()

const forwarded = useForwardPropsEmits(props, emits)
const active = useCachedOverlay(() => emits('update:open', false))
useWorkspaceNavigationClose(async () => {
  if (!props.open) return true
  emits('update:open', false)
  await nextTick()
  // Controlled editors may await a completed private save before accepting
  // close. Let their async handler and the resulting v-model render settle.
  await nextTick()
  return !props.open
})
</script>

<template>
  <DialogRoot
    v-if="active"
    v-slot="slotProps"
    data-slot="dialog"
    v-bind="forwarded"
  >
    <slot v-bind="slotProps" />
  </DialogRoot>
</template>
