<script setup lang="ts">
import { computed, ref } from 'vue';
import { Captions, RefreshCw, Trash2 } from 'lucide-vue-next';
import type { ClipCaptionAnimation, ClipCaptions, ClipFormat, ClipTimeline, ClipTimelineItem, ClipTranscriptStatus } from '../../../../shared/clips';
import { CAPTION_PRESETS, captionItem, editSegmentText, mergeWithNext, presetStyle, removeSegment, repage, splitSegment } from '@/lib/clip-captions';
import EditorTranscriptStatus from './EditorTranscriptStatus.vue';
import CaptionPhraseList from './CaptionPhraseList.vue';

type Mutation = (captions: ClipCaptions, item: ClipTimelineItem) => void;
const props = defineProps<{ timeline: ClipTimeline; format: ClipFormat; current: number; disabled: boolean; recordings: { id: string; name: string; status: ClipTranscriptStatus | null | undefined }[]; ready: boolean; requesting: boolean }>();
const emit = defineEmits<{ generate: [preset: string]; transcribe: [recordingId: string, retry: boolean]; edit: [mutation: Mutation]; seek: [ms: number]; remove: [] }>();
const item = computed(() => captionItem(props.timeline));
const captions = computed(() => item.value?.captions ?? null);
const chosen = ref('pop');
const effects: { id: ClipCaptionAnimation; label: string }[] = [{ id: 'none', label: 'None' }, { id: 'highlight', label: 'Colour' }, { id: 'pop', label: 'Pop' }, { id: 'box', label: 'Box' }, { id: 'reveal', label: 'Reveal' }];
const transparent = (value: string) => value.length === 9 && value.endsWith('00');
function sample(id: string) {
  const style = presetStyle(id);
  return { color: style.color, fontWeight: style.fontWeight, textTransform: style.uppercase ? 'uppercase' as const : undefined, background: transparent(style.background) ? undefined : style.background, textShadow: transparent(style.outline) ? undefined : `0 0 2px ${style.outline}, 0 0 2px ${style.outline}` };
}
function accent(id: string) { const style = presetStyle(id); return style.animation === 'box' ? { background: style.highlight, borderRadius: '3px', padding: '0 2px' } : style.animation === 'none' || style.animation === 'reveal' ? undefined : { color: style.highlight }; }
const duration = () => item.value?.durationMs ?? 0;
function applyPreset(id: string) { emit('edit', value => { const next = presetStyle(id, props.format); value.style = next; repage(value, next.maxWords, duration()); }); }
function setStyle(patch: Partial<ClipCaptions['style']>) { emit('edit', value => { Object.assign(value.style, patch); }); }
function setWords(count: number) { emit('edit', value => repage(value, count, duration())); }
const missing = computed(() => props.recordings.filter(recording => recording.status?.status !== 'complete'));
</script>

<template>
  <div class="nle-bin-scroll nle-captions-panel">
    <section v-if="!captions" class="nle-ai-card">
      <h3><Captions :size="15" />Auto captions</h3>
      <p>Word-timed captions from the speech in this project. Edit any phrase afterwards, like in a mobile editor.</p>
      <EditorTranscriptStatus v-for="recording in recordings" :key="recording.id" :status="recording.status" :name="recordings.length > 1 ? recording.name : undefined" :disabled="disabled" :requesting="requesting" @transcribe="retry => emit('transcribe', recording.id, retry)" />
      <p v-if="!recordings.length" class="clips-subtle">Add a recording to the main video track to caption its speech.</p>
      <div class="nle-caption-presets" role="radiogroup" aria-label="Caption style">
        <button v-for="preset in CAPTION_PRESETS" :key="preset.id" role="radio" :aria-checked="chosen === preset.id" :aria-pressed="chosen === preset.id" @click="chosen = preset.id"><span :style="sample(preset.id)">Go<i :style="accent(preset.id)">d is</i></span>{{ preset.label }}</button>
      </div>
      <button class="clip-button clip-button-primary nle-wide-button" :disabled="disabled || !ready || !recordings.length || missing.length > 0" data-testid="generate-captions" @click="emit('generate', chosen)"><Captions :size="13" />Generate captions</button>
    </section>
    <template v-else>
      <section class="nle-panel-section">
        <h3>Style</h3>
        <div class="nle-caption-presets" role="radiogroup" aria-label="Caption style">
          <button v-for="preset in CAPTION_PRESETS" :key="preset.id" role="radio" :aria-checked="captions.style.preset === preset.id" :aria-pressed="captions.style.preset === preset.id" :disabled="disabled" @click="applyPreset(preset.id)"><span :style="sample(preset.id)">Go<i :style="accent(preset.id)">d is</i></span>{{ preset.label }}</button>
        </div>
        <div class="nle-segmented" role="group" aria-label="Word effect"><button v-for="effect in effects" :key="effect.id" :aria-pressed="captions.style.animation === effect.id" :disabled="disabled" @click="setStyle({ animation: effect.id })">{{ effect.label }}</button></div>
        <label class="clip-field clip-slider-field"><span>Size<output>{{ captions.style.fontSize }}</output></span><input :value="captions.style.fontSize" type="range" min="24" max="140" step="2" aria-label="Caption size" :disabled="disabled" @change="setStyle({ fontSize: Number(($event.target as HTMLInputElement).value) })" /></label>
        <div class="nle-field-grid">
          <label class="clip-field"><span>Text</span><input :value="captions.style.color.slice(0, 7)" type="color" aria-label="Caption colour" :disabled="disabled" @change="setStyle({ color: ($event.target as HTMLInputElement).value })" /></label>
          <label class="clip-field"><span>Highlight</span><input :value="captions.style.highlight.slice(0, 7)" type="color" aria-label="Caption highlight colour" :disabled="disabled" @change="setStyle({ highlight: ($event.target as HTMLInputElement).value })" /></label>
        </div>
        <div class="nle-segmented" role="group" aria-label="Words per phrase"><span>Words</span><button v-for="count in [1, 2, 3, 4, 5, 6]" :key="count" :aria-pressed="captions.style.maxWords === count" :disabled="disabled" @click="setWords(count)">{{ count }}</button></div>
        <div class="nle-toggle-row">
          <button class="clip-button clip-button-quiet" :aria-pressed="captions.style.uppercase" :disabled="disabled" @click="setStyle({ uppercase: !captions.style.uppercase })">AA Caps</button>
          <button class="clip-button clip-button-quiet" :aria-pressed="!transparent(captions.style.outline)" :disabled="disabled" @click="setStyle({ outline: transparent(captions.style.outline) ? '#000000' : '#00000000' })">Outline</button>
          <button class="clip-button clip-button-quiet" :aria-pressed="!transparent(captions.style.background)" :disabled="disabled" @click="setStyle({ background: transparent(captions.style.background) ? '#000000b3' : '#00000000' })">Backdrop</button>
        </div>
      </section>
      <section class="nle-panel-section nle-panel-fill">
        <h3>Phrases<span class="clips-subtle">{{ captions.segments.length }}</span></h3>
        <CaptionPhraseList :segments="captions.segments" :offset-ms="item!.startMs" :current="current" :disabled="disabled" @seek="emit('seek', $event)"
          @text="(id, text) => emit('edit', value => { const segment = value.segments.find(entry => entry.id === id); if (segment) editSegmentText(segment, text); })"
          @split="id => emit('edit', value => { splitSegment(value, id); })" @merge="id => emit('edit', value => { mergeWithNext(value, id); })" @remove="id => emit('edit', value => removeSegment(value, id))" />
      </section>
      <div class="nle-bin-footer nle-caption-footer">
        <button class="clip-button" :disabled="disabled || !ready" title="Rebuild captions from the transcript and the current cut" @click="emit('generate', captions.style.preset)"><RefreshCw :size="12" />Rebuild from speech</button>
        <button class="clip-button clip-button-quiet" :disabled="disabled" @click="emit('remove')"><Trash2 :size="12" />Remove</button>
      </div>
    </template>
  </div>
</template>
