<script setup lang="ts">
import { computed } from 'vue';
import { Minus, Plus } from 'lucide-vue-next';
import type { ClipFormat, ClipTimeline, ClipTimelineItem } from '../../../../shared/clips';
import TemplateTile from './TemplateTile.vue';
import { CAPTION_HIGHLIGHTS, CAPTION_PRESETS, presetStyle } from '@/lib/clip-captions';
import { CAPTION_SIZE, CAPTION_WORDS, captionPlaces, placeCaptions, placeOf, setCaptionColour, setCaptionSize, setCaptionTemplate, setCaptionWords, wordsChoice } from '@/lib/short-edits';

const props = withDefaults(defineProps<{ item: ClipTimelineItem; disabled: boolean; format?: ClipFormat }>(), { format: '9:16' });
const emit = defineEmits<{ edit: [mutation: (timeline: ClipTimeline) => void] }>();
const style = computed(() => props.item.captions!.style);
const place = computed(() => placeOf(props.item, props.format));
</script>

<template>
  <div class="short-options">
    <div class="short-templates" role="group" aria-label="Caption style">
      <button v-for="preset in CAPTION_PRESETS" :key="preset.id" type="button" :aria-pressed="style.preset === preset.id" :disabled="disabled" @click="emit('edit', timeline => setCaptionTemplate(timeline, preset.id, format))">
        <TemplateTile :caption-style="presetStyle(preset.id, format)" /><span>{{ preset.label }}</span>
      </button>
    </div>
    <div class="short-row">
      <span>Size</span>
      <div class="short-stepper">
        <button type="button" aria-label="Smaller" :disabled="disabled || style.fontSize <= CAPTION_SIZE.min" @click="emit('edit', timeline => setCaptionSize(timeline, style.fontSize - CAPTION_SIZE.step))"><Minus :size="13" /></button>
        <output aria-live="polite">{{ style.fontSize }}</output>
        <button type="button" aria-label="Larger" :disabled="disabled || style.fontSize >= CAPTION_SIZE.max" @click="emit('edit', timeline => setCaptionSize(timeline, style.fontSize + CAPTION_SIZE.step))"><Plus :size="13" /></button>
      </div>
    </div>
    <div class="short-row">
      <span>Words</span>
      <div class="short-segments" role="group" aria-label="Words at a time">
        <button v-for="choice in CAPTION_WORDS" :key="choice.id" type="button" :aria-pressed="wordsChoice(style.maxWords) === choice.id" :disabled="disabled" @click="emit('edit', timeline => setCaptionWords(timeline, choice.words))">{{ choice.label }}</button>
      </div>
    </div>
    <div class="short-row">
      <span>Place</span>
      <div class="short-segments" role="group" aria-label="Place">
        <button v-for="choice in captionPlaces(format)" :key="choice.label" type="button" :aria-pressed="place === choice.label" :disabled="disabled" @click="emit('edit', timeline => placeCaptions(timeline, choice.centre))">{{ choice.label }}</button>
      </div>
    </div>
    <div class="short-row">
      <span>Colour</span>
      <div class="short-swatches" role="group" aria-label="Highlight colour">
        <button v-for="swatch in CAPTION_HIGHLIGHTS" :key="swatch.id" type="button" class="shorts-swatch" data-selection-swatch :style="{ background: swatch.value }" :aria-pressed="style.highlight === swatch.value" :aria-label="`Highlight ${swatch.id}`" :disabled="disabled" @click="emit('edit', timeline => setCaptionColour(timeline, swatch.value))" />
      </div>
    </div>
  </div>
</template>
