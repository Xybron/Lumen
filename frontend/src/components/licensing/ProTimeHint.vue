<script setup lang="ts">
// One line beside a Pro action on the Free plan: what it uses and what is left.
import { computed } from 'vue';
import { useAccessStore } from '@/stores/access';
import { formatProTime } from '@/lib/pro-time';
const props = defineProps<{ uses?: 'quick' | 'long' }>();
const access = useAccessStore();
const text = computed(() => {
  const time = access.status?.proTime;
  if (!time || access.plan === 'pro') return '';
  if (time.overtime) return 'Pro time has run out. This session can finish.';
  if (time.remainingSeconds <= 0) return '';
  const left = `${formatProTime(time.remainingSeconds)} of Pro time left`;
  if (!props.uses) return left;
  return `Uses ${props.uses === 'long' ? time.aiLongMinutes : time.aiQuickMinutes} min of Pro time · ${left}`;
});
</script>
<template><p v-if="text" class="pro-time-hint" role="status">{{ text }}</p></template>
<style scoped>.pro-time-hint{margin:6px 0 0;font-size:11px;line-height:1.5;color:var(--text-muted)}</style>
