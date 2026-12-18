<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type { Passage, WordView } from '@/lib/clip-text-edit';
import { paragraphs, type CaptionLink, type TextSelection } from '@/lib/transcript-view';
import '@/styles/transcript.css';

// The words the cut plays, as running text. Cut words stay, struck through, to put back; faded words either side extend a passage.
const props = defineProps<{ passages: readonly Passage[]; links: ReadonlyMap<string, CaptionLink>; selection: TextSelection | null; atMs: number; playing: boolean; disabled: boolean }>();
const emit = defineEmits<{ pick: [passage: string, index: number, extend: boolean]; pause: [passage: string, index: number] }>();
const list = ref<HTMLElement | null>(null);
const blocks = computed(() => props.passages.map(passage => ({ id: passage.id, paragraphs: paragraphs(passage) })));
const text = (word: WordView) => props.links.get(word.key)?.text ?? word.text;
const chosen = (passage: string, index: number) => props.selection?.passage === passage && index >= props.selection.from && index <= props.selection.to;
const classes = (passage: string, index: number, word: WordView) => ({
  sel: chosen(passage, index), cut: !word.clip && !word.outside, outside: !word.clip && word.outside, stumble: word.stumble && !!word.clip, em: !!props.links.get(word.key)?.emphasis,
});
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)}s`;

// The word being heard is lit without re-rendering the whole transcript on every frame.
const heard = computed(() => {
  let key = '';
  for (const passage of props.passages) for (const word of passage.words) if (word.atMs !== null && word.atMs <= props.atMs && props.atMs < word.endAtMs! + 400) key = word.key;
  return key;
});
let lit: Element | null = null, shown = false;
watch([heard, blocks, () => props.selection, () => props.links], async ([key]) => {
  await nextTick();
  lit?.classList.remove('now');
  lit = key ? list.value?.querySelector(`[data-key="${CSS.escape(key)}"]`) ?? null : null;
  lit?.classList.add('now');
  // Opens at the word being heard, then follows it while playing.
  if (lit && (props.playing || !shown)) { lit.scrollIntoView({ block: shown ? 'nearest' : 'center' }); shown = true; }
}, { immediate: true });
</script>

<template>
  <div ref="list" class="transcript-text">
    <section v-for="block in blocks" :key="block.id" class="transcript-passage">
      <p v-for="paragraph in block.paragraphs" :key="paragraph.id" :class="{ 'is-outside': paragraph.words[0]?.word.outside }">
        <template v-for="{ index, word } in paragraph.words" :key="word.key">
          <button type="button" class="transcript-word" :class="classes(block.id, index, word)" :data-key="word.key" @click="emit('pick', block.id, index, $event.shiftKey)">{{ text(word) }}</button>
          <button v-if="word.pause" type="button" class="transcript-pause" :class="{ removed: word.pause.removed }" :disabled="disabled"
            :aria-label="word.pause.removed ? `Put back the ${seconds(word.pause.ms)} pause` : `Remove the ${seconds(word.pause.ms)} pause`"
            :title="word.pause.removed ? 'Pause removed. Click to put it back' : 'Long pause. Click to remove it'" @click="emit('pause', block.id, index)">{{ seconds(word.pause.ms) }}</button>
        </template>
      </p>
    </section>
    <p v-if="!passages.length" class="transcript-empty">Nothing on the main track has a transcript yet.</p>
  </div>
</template>
