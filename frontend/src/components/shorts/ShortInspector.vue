<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { X } from 'lucide-vue-next';
import type { ClipShortInfo, ClipTimeline, ClipTimelineItem } from '../../../../shared/clips';
import ShortCaptionOptions from './ShortCaptionOptions.vue';
import ShortPostFields from './ShortPostFields.vue';
import InfoTip from './InfoTip.vue';
import TextSelectionBar from '@/components/clips/TextSelectionBar.vue';
import TranscriptSuggestions, { type Suggestion } from '@/components/clips/TranscriptSuggestions.vue';
import { editWord, hookAlways, setHookSpan, setHookText, toggleEmphasis } from '@/lib/short-edits';
import { mediaDuration } from '@/lib/media-library';
import { cardReference, cardVersion, removeScriptureCard } from '@/lib/clip-scripture';
import type { CaptionLink, SelectionSummary } from '@/lib/transcript-view';
import type { ShortMutation as Mutation, ShortSelection } from '@/composables/useShortEditor';

const props = defineProps<{
  selection: ShortSelection; timeline: ClipTimeline; info: ClipShortInfo | undefined; captions: ClipTimelineItem | null; hook: ClipTimelineItem | null; disabled: boolean;
  summary: SelectionSummary | null; links: ReadonlyMap<string, CaptionLink>; suggestions: readonly Suggestion[];
}>();
const emit = defineEmits<{ edit: [mutation: Mutation]; close: []; cut: [] }>();
const chosen = computed(() => props.selection?.kind === 'text' ? props.summary : null);
// One heard word with a caption can be retyped and coloured; any choice of words can be cut.
const word = computed(() => chosen.value && chosen.value.words.length === 1 ? props.links.get(chosen.value.words[0]!.key) ?? null : null);
const atMs = computed(() => chosen.value?.words.find(value => value.atMs !== null)?.atMs ?? null);
const text = ref('');
watch(() => props.selection?.kind === 'hook' ? props.hook?.text ?? '' : word.value?.text ?? '', value => { text.value = value; }, { immediate: true });
const card = computed(() => { const chosenCard = props.selection; return chosenCard?.kind === 'scripture' ? props.timeline.tracks.flatMap(track => track.items).find(item => item.id === chosenCard.id) ?? null : null; });
const heading = computed(() => chosen.value ? (word.value ? 'Word' : 'Selection') : props.selection?.kind === 'hook' ? 'Hook title' : props.selection?.kind === 'scripture' ? 'Scripture' : 'Captions');
function commit() {
  const value = text.value.trim(), selected = word.value;
  if (props.selection?.kind === 'hook' && value && value !== props.hook?.text) emit('edit', (timeline, short) => setHookText(timeline, short, value));
  else if (selected && value && value !== selected.text) emit('edit', timeline => editWord(timeline, selected.segment, selected.index, value));
}
</script>

<template>
  <aside class="short-inspector" aria-label="Properties">
    <template v-if="!selection || (selection.kind === 'text' && !chosen)">
      <TranscriptSuggestions :items="suggestions" :disabled="disabled" />
      <p class="short-hint">Select anything on the picture to change it.</p>
      <ShortPostFields v-if="info" :info="info" :disabled="disabled" @edit="mutation => emit('edit', mutation)" />
    </template>
    <template v-else>
      <div class="short-panel-head"><h2>{{ heading }}</h2><span v-if="atMs !== null" class="short-at">{{ mediaDuration(atMs) }}</span><button type="button" class="clip-icon-button" aria-label="Close" @click="emit('close')"><X :size="14" /></button></div>
      <ShortCaptionOptions v-if="selection.kind === 'captions' && captions?.captions" :item="captions" :disabled="disabled" @edit="mutation => emit('edit', mutation)" />
      <div v-else-if="chosen" class="short-options">
        <template v-if="word">
          <input v-model="text" class="short-input" aria-label="Word" maxlength="40" :disabled="disabled" @keydown.enter.prevent="commit" @blur="commit" />
          <button type="button" class="clip-button short-colour-word" :aria-pressed="word.emphasis" :disabled="disabled" @click="emit('edit', timeline => toggleEmphasis(timeline, word!.segment, word!.index))"><i aria-hidden="true" />Colour word</button>
        </template>
        <TextSelectionBar :summary="chosen" :disabled="disabled" @toggle="emit('cut')" />
      </div>
      <div v-else-if="card" class="short-options">
        <p class="short-verse">{{ card.text }}</p>
        <div class="short-verse-meta"><span>{{ cardReference(card) }}</span><span v-if="cardVersion(card)" class="short-version">{{ cardVersion(card) }}</span><InfoTip label="About the version" text="Uses the Bible version chosen in Lumen Scripture." /></div>
        <button type="button" class="clip-button" :disabled="disabled" @click="emit('edit', timeline => { removeScriptureCard(timeline, card!.id); }); emit('close')">Remove</button>
      </div>
      <div v-else-if="selection.kind === 'hook' && hook" class="short-options">
        <textarea v-model="text" class="short-input" rows="3" aria-label="Hook title" maxlength="160" :disabled="disabled" @keydown.enter.exact.prevent="commit" @blur="commit" />
        <div class="short-row">
          <span>Show</span>
          <div class="short-segments" role="group" aria-label="Show hook">
            <button type="button" :aria-pressed="!hookAlways(timeline)" :disabled="disabled" @click="emit('edit', value => setHookSpan(value, false))">First 3 s</button>
            <button type="button" :aria-pressed="hookAlways(timeline)" :disabled="disabled" @click="emit('edit', value => setHookSpan(value, true))">Always</button>
          </div>
        </div>
      </div>
    </template>
  </aside>
</template>
