<script setup lang="ts">
import { useConnectivityStore } from '@/stores/connectivity';
import { Cloud, Cpu } from 'lucide-vue-next';
const connectivity = useConnectivityStore();
defineProps<{modelValue:'assemblyai'|'local';disabled?:boolean;label?:string}>();
const emit=defineEmits<{ 'update:modelValue':[value:'assemblyai'|'local'] }>();
</script>

<template>
  <div class="listening-method" role="group" :aria-label="label||'Listening method'">
    <button type="button" :disabled="disabled || connectivity.internetUnavailable" :title="connectivity.internetUnavailable ? 'Cloud listening requires internet' : undefined" :aria-pressed="modelValue==='assemblyai'" @click="emit('update:modelValue','assemblyai')"><Cloud :size="19" aria-hidden="true" class="cloud-icon" /><span>Cloud</span></button>
    <button type="button" :disabled="disabled" :aria-pressed="modelValue==='local'" @click="emit('update:modelValue','local')"><Cpu :size="19" aria-hidden="true" /><span>Local</span></button>
  </div>
  <p v-if="connectivity.internetUnavailable" class="listening-offline-hint" role="status">Cloud requires internet. Local works offline with an installed speech model.</p>
</template>

<style scoped>
.listening-offline-hint { margin: 6px 0 0; color: var(--text-muted); font-size: 11px; line-height: 1.5; }
.listening-method { display: flex; gap: 8px; width: 100%; }
.listening-method button { display: flex; flex: 1; align-items: center; justify-content: center; gap: 9px; min-width: 0; min-height: 46px; padding: 10px 14px; border: 1px solid transparent; border-radius: 12px; background: var(--surface-2, #222528); color: var(--text-muted, #a5a8ad); font-size: 14px; font-weight: 500; cursor: pointer; transition: background-color 140ms, border-color 140ms, color 140ms; }
.listening-method button:hover:not(:disabled) { background: var(--bg-hover, #2b2e31); color: var(--text-primary, #f4f4f5); }
.listening-method button[aria-pressed="true"] { border-color: color-mix(in srgb, var(--accent, #ddfb73) 48%, transparent); background: color-mix(in srgb, var(--accent, #ddfb73) 8%, var(--surface-2, #222528)); color: var(--text-primary, #f4f4f5); }
.listening-method button:focus-visible { outline: 2px solid var(--accent, #ddfb73); outline-offset: 3px; }
.listening-method button:disabled { opacity: .55; cursor: default; }
.listening-method svg { flex-shrink: 0; }
.cloud-icon { fill: currentColor; }
@media (prefers-reduced-motion: reduce) { .listening-method button { transition: none; } }
</style>
