<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { ChevronsDownUp, ChevronsUpDown, Search, Trash2 } from 'lucide-vue-next';
import type { ClipCaptionSegment } from '../../../../shared/clips';
import { captionText } from '@/lib/clip-captions';
import { formatClipTime } from '@/lib/clip-timeline';

// One row per on-screen phrase. Rows are plain text until edited, so a full
// sermon's worth of captions stays light; Enter or blur commits an edit.
const props = defineProps<{ segments: ClipCaptionSegment[]; offsetMs: number; current: number; disabled: boolean }>();
const emit = defineEmits<{ seek: [ms: number]; text: [id: string, text: string]; split: [id: string]; merge: [id: string]; remove: [id: string] }>();
const editing = ref<string | null>(null), draft = ref(''), query = ref(''), list = ref<HTMLElement | null>(null);
const localMs = computed(() => props.current - props.offsetMs);
const activeId = computed(() => props.segments.find(segment => localMs.value >= segment.startMs && localMs.value < segment.endMs)?.id ?? null);
const visible = computed(() => { const text = query.value.trim().toLowerCase(); return text ? props.segments.filter(segment => captionText(segment).toLowerCase().includes(text)) : props.segments; });
function edit(segment: ClipCaptionSegment) {
  if (props.disabled) return;
  editing.value = segment.id; draft.value = captionText(segment);
  emit('seek', props.offsetMs + segment.startMs);
  void nextTick(() => { const input = list.value?.querySelector<HTMLInputElement>(`[data-caption-input="${segment.id}"]`); input?.focus(); input?.select(); });
}
function commit(segment: ClipCaptionSegment) {
  if (editing.value !== segment.id) return;
  editing.value = null;
  if (draft.value.trim() && draft.value.trim() !== captionText(segment)) emit('text', segment.id, draft.value);
}
function keydown(event: KeyboardEvent, segment: ClipCaptionSegment) {
  if (event.key === 'Enter') { event.preventDefault(); commit(segment); }
  else if (event.key === 'Escape') { event.preventDefault(); editing.value = null; }
}
// Follow the playhead while playing, unless the operator is editing a phrase.
watch(activeId, id => {
  if (!id || editing.value || query.value) return;
  list.value?.querySelector(`[data-caption-row="${id}"]`)?.scrollIntoView({ block: 'nearest' });
});
</script>

<template>
  <div class="nle-phrases">
    <label data-field-group class="nle-bin-search"><Search :size="12" /><input v-model="query" aria-label="Search captions" placeholder="Search captions" /></label>
    <ol ref="list" class="nle-phrase-list" aria-label="Caption phrases">
      <li v-for="segment in visible" :key="segment.id" class="nle-phrase" :class="{ active: segment.id === activeId, editing: segment.id === editing }" :data-caption-row="segment.id">
        <button class="nle-phrase-time" :aria-label="`Go to ${formatClipTime(offsetMs + segment.startMs)}`" @click="emit('seek', offsetMs + segment.startMs)">{{ formatClipTime(offsetMs + segment.startMs, true).slice(3, 10) }}</button>
        <input v-if="segment.id === editing" v-model="draft" class="nle-phrase-input" :data-caption-input="segment.id" maxlength="600" aria-label="Caption text" @blur="commit(segment)" @keydown="keydown($event, segment)" />
        <button v-else class="nle-phrase-text" :disabled="disabled" :aria-label="`Edit caption: ${captionText(segment)}`" @click="edit(segment)">{{ captionText(segment) }}</button>
        <span class="nle-phrase-actions">
          <button class="clip-icon-button" :disabled="disabled || segment.words.length < 2" aria-label="Split phrase" title="Split into two phrases" @click="emit('split', segment.id)"><ChevronsUpDown :size="12" /></button>
          <button class="clip-icon-button" :disabled="disabled || segment.id === segments[segments.length - 1]?.id" aria-label="Merge with next phrase" title="Merge with next phrase" @click="emit('merge', segment.id)"><ChevronsDownUp :size="12" /></button>
          <button class="clip-icon-button" :disabled="disabled" aria-label="Delete phrase" title="Delete phrase" @click="emit('remove', segment.id)"><Trash2 :size="12" /></button>
        </span>
      </li>
    </ol>
    <p v-if="!visible.length" class="nle-empty-note">{{ query ? 'No captions match your search.' : 'No caption phrases left.' }}</p>
  </div>
</template>
