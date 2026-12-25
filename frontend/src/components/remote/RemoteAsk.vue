<script setup lang="ts">
import { ref } from 'vue';
import type { Ask } from './useAsks';
import { useSettled } from './useSettled';

/** `place`: where it is on the screen. On a card the name of the link leads to Share remote. */
const props = defineProps<{ ask: Ask; place: string | number; card?: boolean }>();
const emit = defineEmits<{ open: [] }>();
const settled = useSettled(() => props.place), busy = ref(false), error = ref('');
async function press(run: () => Promise<string>) {
  if (!settled.value || busy.value) return;
  busy.value = true; error.value = '';
  error.value = await run();
  busy.value = false;
}
</script>

<template>
  <div class="remote-ask" role="group" :aria-label="ask.title">
    <span v-if="ask.number !== undefined" class="remote-ask-mark" title="The same number is on their phone"><span class="sr-only">Number </span>{{ ask.number }}</span>
    <span v-else class="remote-ask-mark" aria-hidden="true"><component :is="ask.icon" :size="17" /></span>
    <div class="remote-ask-copy">
      <strong>{{ ask.title }}</strong>
      <p><button v-if="card" type="button" title="Open in Share remote" @mousedown.prevent @click="settled && emit('open')">{{ ask.detail }}</button><template v-else>{{ ask.detail }}</template></p>
      <p v-for="note in ask.notes" :key="note" class="remote-ask-note">{{ note }}</p>
      <p v-if="error" class="remote-ask-error" role="alert">{{ error }}</p>
    </div>
    <!-- Not focused by a click: Space stays with whatever had the keyboard, such as Cut in Multiview. -->
    <div class="remote-ask-actions" :class="{ settled: settled && !busy }"><button v-for="action in ask.actions" :key="action.label" type="button" :class="{ main: action.main }" :aria-disabled="!settled || busy" @mousedown.prevent @click="press(action.run)">{{ action.label }}</button></div>
  </div>
</template>

<style scoped>
.remote-ask { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 12px; min-width: 0; color: var(--text-primary); font-size: 12px; line-height: 1.5; }
.remote-ask-mark { display: grid; flex: none; align-self: flex-start; place-items: center; min-width: 38px; height: 38px; padding: 0 6px; border: 1px solid var(--selection-border); border-radius: 10px; background: var(--selection-fill); color: var(--accent); font-size: 16px; font-weight: 600; font-variant-numeric: tabular-nums; }
.remote-ask-copy { flex: 1 1 150px; min-width: 0; overflow-wrap: anywhere; }
.remote-ask-copy strong { display: block; font-size: 13px; font-weight: 600; text-wrap: pretty; }
.remote-ask-copy p { margin: 0; color: var(--text-muted); }
.remote-ask-copy button { text-align: left; }
.remote-ask-copy button:hover { color: var(--text-primary); text-decoration: underline; text-underline-offset: 2px; }
.remote-ask-copy .remote-ask-note { color: var(--status-pending); }
.remote-ask-copy .remote-ask-error { color: var(--status-live); }
.remote-ask-actions { display: flex; flex: none; gap: 8px; margin-left: auto; opacity: .55; transition: opacity .15s; }
.remote-ask-actions.settled { opacity: 1; }
.remote-ask-actions button { min-height: 34px; padding: 7px 14px; border: 1px solid var(--border-glow); border-radius: 8px; background: var(--surface-2); color: var(--text-primary); font-size: 12px; font-weight: 500; line-height: 18px; }
.remote-ask-actions button:hover { border-color: rgba(255, 255, 255, .23); background: var(--surface-3); }
.remote-ask-actions .main { border-color: transparent; background: var(--accent); color: var(--accent-foreground); }
.remote-ask-actions .main:hover { border-color: transparent; background: var(--accent-hover); }
.remote-ask-actions button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@media (pointer: coarse) { .remote-ask-actions button { min-height: 44px; } }
</style>
