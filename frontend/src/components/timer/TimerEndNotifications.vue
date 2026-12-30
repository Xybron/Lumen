<script setup lang="ts">
import { onUnmounted, watch } from 'vue';
import { toast } from 'vue-sonner';
import { useTimerNames } from '@/composables/useTimerNames';
import { useTimers } from '@/lib/timer-client';
import { createTimerEndNotices, openTimer } from '@/lib/timer-end-notices';

const timers = useTimers(), names = useTimerNames();
const observe = createTimerEndNotices(() => names.value ?? { scenes: [], channels: [], outputs: [] });
const shown = new Set<string>();
watch(timers.snapshot, state => {
  if (!state) return;
  for (const { id, title, description } of observe(state)) {
    shown.add(id);
    toast.warning(title, { id, description, duration: 10000 });
  }
}, { immediate: true, flush: 'sync' });
// That timer's own page says the same, right where the notice would cover it.
watch(openTimer, id => { if (id) toast.dismiss(`timer-end-${id}`); });
onUnmounted(() => { for (const id of shown) toast.dismiss(id); });
</script>

<template />
