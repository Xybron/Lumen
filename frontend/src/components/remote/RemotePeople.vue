<script setup lang="ts">
import { nextTick, ref } from 'vue';
import { X } from 'lucide-vue-next';
import { REMOTE_LIMITS } from '../../../../shared/remote-control.js';
import { readAddresses } from '@/lib/remote/people';
import { useRemoteLinksStore } from '@/stores/remote-links';

const props = defineProps<{ people: string[]; /** Phones that are on the link already. */ phones: number }>();
const emit = defineEmits<{ change: [people: string[]] }>();
const store = useRemoteLinksStore();
const text = ref(''), error = ref(''), field = ref<HTMLInputElement>(), list = ref<HTMLUListElement>();
/** What can't be read stays in the field, so a typing mistake is corrected and not typed again. */
function add() {
  if (!text.value.trim()) { text.value = error.value = ''; return; }
  const { people, rest } = readAddresses(text.value);
  const added = people.filter(address => !props.people.includes(address)), room = REMOTE_LIMITS.people - props.people.length;
  text.value = [...added.slice(Math.max(0, room)), rest].filter(Boolean).join(', ');
  error.value = added.length > room ? `A link can have ${REMOTE_LIMITS.people} people. Make another link for the rest.` : rest ? `“${rest}” isn’t an email address.` : '';
  if (added.length && room > 0) emit('change', [...props.people, ...added.slice(0, room)]);
}
async function remove(address: string, index: number) {
  emit('change', props.people.filter(item => item !== address));
  await nextTick();
  (list.value?.querySelectorAll('button')[Math.min(index, props.people.length - 1)] ?? field.value)?.focus();
}
/** A pasted list is read at once, before the field drops its line breaks. A piece of an address waits for the rest. */
function paste(event: ClipboardEvent) {
  const pasted = event.clipboardData?.getData('text') ?? '', input = event.target as HTMLInputElement;
  if (!/[\s,;]|@.+\./.test(pasted.trim())) return;
  event.preventDefault();
  text.value = input.value.slice(0, input.selectionStart ?? 0) + pasted + input.value.slice(input.selectionEnd ?? 0);
  add();
}
function key(event: KeyboardEvent) {
  if (event.isComposing || !['Enter', ',', ';', ' '].includes(event.key)) return;
  event.preventDefault(); add();
}
</script>

<template>
  <div class="share-people">
    <ul v-if="people.length" ref="list" aria-label="People who can open it">
      <li v-for="(address, index) in people" :key="address"><span :title="address">{{ address }}</span><button type="button" :aria-label="`Remove ${address}`" @click="remove(address, index)"><X :size="13" aria-hidden="true" /></button></li>
    </ul>
    <input ref="field" v-model="text" class="share-input" type="text" inputmode="email" autocomplete="off" autocapitalize="none" spellcheck="false" :aria-label="people.length ? 'Add another email address' : 'Add an email address'" :placeholder="people.length ? 'Add another email address' : 'Add an email address'" :aria-invalid="!!error || undefined" aria-describedby="share-people-help" @keydown="key" @paste="paste" @blur="add" @input="error = ''">
    <p v-if="error" class="share-error" role="alert">{{ error }}</p>
    <p id="share-people-help" class="share-hint">{{ store.data?.email === false ? 'Codes can’t be emailed right now, so you’re asked about each phone here instead.' : people.length ? 'Each confirms with a code sent to their email.' : `Nobody ${phones ? 'else ' : ''}can open it yet. You can paste a whole list.` }}</p>
  </div>
</template>

<style scoped>
.share-people { margin-top: 10px; }
/* Ends in the middle of a row when there are more. */
ul { display: flex; flex-wrap: wrap; gap: 6px; max-height: 150px; margin: 0 0 8px; padding: 0; overflow-y: auto; list-style: none; scrollbar-width: thin; }
li { display: inline-flex; align-items: center; max-width: 100%; min-height: 28px; padding-left: 10px; border: 1px solid var(--border-hair); border-radius: 8px; background: var(--surface-2); font-size: 12px; line-height: 18px; }
li span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
li button { display: grid; flex: none; place-items: center; width: 26px; height: 26px; border-radius: 7px; color: var(--text-muted); }
li button:hover { background: var(--bg-hover); color: var(--text-primary); }
li button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
@media (pointer: coarse) { ul { max-height: 172px; } li button { width: 44px; height: 44px; } }
</style>
