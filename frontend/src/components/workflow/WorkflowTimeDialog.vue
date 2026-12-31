<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { WORKFLOW_LIMITS } from '../../../../shared/workflows.js';

/** Any other time than the usual ones, in minutes and seconds. */
const open = defineModel<boolean>('open', { required: true });
const props = defineProps<{ title: string; value: number }>();
const emit = defineEmits<{ choose: [ms: number] }>();
const minutes = ref<number | ''>(0), seconds = ref<number | ''>(0);
watch(open, is => { if (is) { const all = Math.round(props.value / 1000); minutes.value = Math.floor(all / 60); seconds.value = all % 60; } });
const ms = computed(() => (Number(minutes.value) * 60 + Number(seconds.value)) * 1000);
const fits = computed(() => Number.isInteger(ms.value) && Number(minutes.value) >= 0 && Number(seconds.value) >= 0 && ms.value >= WORKFLOW_LIMITS.minMs && ms.value <= WORKFLOW_LIMITS.maxMs);
function save() { if (!fits.value) return; emit('choose', ms.value); open.value = false; }
const all = (event: FocusEvent) => (event.target as HTMLInputElement).select();
</script>

<template>
  <Dialog v-model:open="open"><DialogContent class="sm:max-w-xs"><DialogHeader><DialogTitle>{{ title }}</DialogTitle><DialogDescription>From 1 second to 4 hours.</DialogDescription></DialogHeader>
    <form class="grid gap-4" @submit.prevent="save">
      <div class="workflow-time"><label><input v-model="minutes" type="number" min="0" max="240" inputmode="numeric" aria-label="Minutes" @focus="all" />min</label><label><input v-model="seconds" type="number" min="0" max="59" inputmode="numeric" aria-label="Seconds" autofocus @focus="all" />s</label></div>
      <DialogFooter><Button type="button" variant="ghost" @click="open = false">Cancel</Button><Button type="submit" variant="accent" :disabled="!fits">Save time</Button></DialogFooter>
    </form></DialogContent></Dialog>
</template>

<style scoped>
.workflow-time { display: flex; gap: 8px; }
.workflow-time label { display: flex; flex: 1; align-items: center; gap: 6px; height: 40px; padding: 0 12px; border: 1px solid var(--border-glow); border-radius: 8px; background: var(--surface-2); color: var(--text-muted); font-size: 12px; }
.workflow-time label:focus-within { border-color: var(--field-focus-border); box-shadow: var(--field-focus-ring); }
.workflow-time input { flex: 1; min-width: 0; height: 100%; border: 0; background: none; color: var(--text-primary); font-size: 16px; font-variant-numeric: tabular-nums; outline: none; appearance: textfield; }
.workflow-time input::-webkit-inner-spin-button { appearance: none; }
</style>
