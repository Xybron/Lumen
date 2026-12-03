<script setup lang="ts">
import { onUnmounted, watch } from 'vue';
import { toast } from 'vue-sonner';
import { useTimers } from '@/lib/timer-client';
import { createTimerStartNotices } from '@/lib/timer-start-notices';

const timers = useTimers(), observe = createTimerStartNotices();
const shown = new Set<string>();
watch(timers.snapshot, state => {
  if (!state) return;
  for (const notice of observe(state)) {
    shown.add(notice.id);
    const show = notice.warning ? toast.warning : toast.success;
    show(notice.title, { id: notice.id, description: notice.description, duration: 6000 });
  }
}, { immediate: true, flush: 'sync' });
onUnmounted(() => { for (const id of shown) toast.dismiss(id); });
</script>

<template />
