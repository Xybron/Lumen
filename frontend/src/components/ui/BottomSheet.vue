<script setup lang="ts">
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';

withDefaults(defineProps<{ open: boolean; title?: string }>(), { title: 'Actions' });
const emit = defineEmits<{ (e: 'update:open', value: boolean): void }>();
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent position="bottom" class="operator-bottom-sheet">
      <div class="mx-auto h-1 w-10 rounded-full bg-white/20 mb-1" aria-hidden="true" />
      <DialogTitle class="pr-8">{{ title }}</DialogTitle>
      <slot />
    </DialogContent>
  </Dialog>
</template>
