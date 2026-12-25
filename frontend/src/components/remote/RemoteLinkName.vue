<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from 'vue';
import { Pencil } from 'lucide-vue-next';
import type { RemoteLink } from '../../../../shared/remote-control';
import { REMOTE_LIMITS, cleanRemoteName } from '../../../../shared/remote-control.js';
import { useRemoteLinksStore } from '@/stores/remote-links';

const props = defineProps<{ link: RemoteLink }>();
const store = useRemoteLinksStore();
/** Null when nobody is typing. A name that arrives from another window doesn't touch what is being typed. */
const draft = ref<string | null>(null), field = ref<HTMLInputElement>(), button = ref<HTMLButtonElement>();
async function edit() { draft.value = props.link.name; await nextTick(); field.value?.select(); }
function save() {
  const name = cleanRemoteName(draft.value ?? ''), was = props.link.name;
  draft.value = null;
  if (name && name !== was) void store.change(props.link, { name });
}
async function end(keep: boolean) {
  if (keep) save(); else draft.value = null;
  await nextTick(); button.value?.focus();
}
onBeforeUnmount(() => { if (draft.value !== null) save(); });
</script>

<template>
  <input v-if="draft !== null" ref="field" v-model="draft" class="share-name-field" type="text" :maxlength="REMOTE_LIMITS.name" autocomplete="off" aria-label="Link name" @blur="save" @keydown.enter.prevent="!$event.isComposing && end(true)" @keydown.esc.stop.prevent="end(false)">
  <button v-else ref="button" type="button" class="share-name" :aria-label="`Rename ${link.name}`" @click="edit"><span>{{ link.name }}</span><Pencil :size="11" aria-hidden="true" /></button>
</template>

<style scoped>
.share-name, .share-name-field { min-height: 26px; margin: 1px 0 0 -7px; padding: 2px 6px; border: 1px solid transparent; border-radius: 6px; color: var(--text-muted); font-size: 12px; line-height: 20px; }
.share-name { display: inline-flex; align-items: center; gap: 6px; max-width: calc(100% + 7px); text-align: left; }
.share-name span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.share-name svg { flex: none; opacity: .7; }
.share-name:hover { background: var(--bg-hover); color: var(--text-primary); }
.share-name:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.share-name-field { display: block; width: min(260px, calc(100% + 7px)); border-color: var(--border-glow); background: var(--surface-2); color: var(--text-primary); }
.share-name-field:focus-visible { outline-offset: -1px; }
@media (pointer: coarse) { .share-name { min-height: 44px; } }
</style>
