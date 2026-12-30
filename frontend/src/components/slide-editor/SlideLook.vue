<script setup lang="ts">
import { computed, ref } from 'vue';
import { useElementBounding } from '@vueuse/core';
import { Crop, Image, List, Maximize, MoveHorizontal, PanelTop, Quote, SunDim, Type } from 'lucide-vue-next';
import BackgroundPresetPicker from '@/components/appearance/BackgroundPresetPicker.vue';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { hasWords, isMediaSlide, isPicture } from '@/lib/slide-kinds';
import SlideVideoRow from './SlideVideoRow.vue';
import type { Background, Item } from '@/types';

/** One short row per choice, right under the preview that shows its result. */
const props = defineProps<{ item: Item; listening: boolean }>();
const emit = defineEmits<{ change: [patch: Partial<Item>]; background: [patch: Partial<Background>]; preset: [background: Background]; listen: [on: boolean] }>();

const LAYOUTS = [
  { value: 'general', label: 'General', hint: 'Title, text and reference', icon: PanelTop },
  { value: 'statement', label: 'One thought', hint: 'A single bold message', icon: Type },
  { value: 'quote', label: 'Quote', hint: 'Words worth reflecting on', icon: Quote },
  { value: 'key-points', label: 'Key points', hint: 'One point per line', icon: List },
] as const;
const FITS = [
  { value: 'cover', label: 'Cover', hint: 'Fills the screen and crops what does not fit', icon: Crop },
  { value: 'contain', label: 'Contain', hint: 'Shows all of it, with bars where needed', icon: Maximize },
  { value: 'fill', label: 'Fill', hint: 'Stretches it to the screen', icon: MoveHorizontal },
] as const;
const words = computed(() => hasWords(props.item.type)), media = computed(() => isMediaSlide(props.item.type));
const picture = computed(() => isPicture(props.item.background) ? props.item.background : undefined);
const darken = computed(() => picture.value?.overlayOpacity ?? 0.35), pictureOpen = ref(false);
// Pictures and styles open over the words, so the preview shows each one as it is tried.
// In one column there is no room beside it, and they open from their button.
const rows = ref<HTMLElement | null>(null), { left } = useElementBounding(rows), beside = computed(() => left.value > 300 ? rows.value : null);
const number = (event: Event) => Number((event.target as HTMLInputElement).value);
</script>

<template>
  <div ref="rows" class="slide-rows">
    <template v-if="words">
      <div class="inspector-prop"><span>Layout</span>
        <div class="inspector-segmented" data-testid="slide-layout-options" role="group" aria-label="Slide layout"><button v-for="layout in LAYOUTS" :key="layout.value" type="button" :aria-pressed="(item.layout ?? 'general') === layout.value" :title="layout.hint" @click="emit('change', { layout: layout.value })"><component :is="layout.icon" :size="14" />{{ layout.label }}</button></div>
      </div>
      <div class="inspector-prop"><span>Background</span>
        <div class="slide-look-line slide-background-line">
          <BackgroundPresetPicker inline :beside="beside" :model-value="item.background" @update:model-value="emit('preset', $event)" />
          <Popover v-model:open="pictureOpen">
            <PopoverTrigger as-child><button type="button" class="slide-button" aria-label="Image or video background" title="Use an image or a video" :aria-pressed="!!picture"><Image :size="14" />Media</button></PopoverTrigger>
            <PopoverContent class="slide-media-popover" :side="beside ? 'left' : 'top'" align="end" :reference="beside ?? undefined" :side-offset="beside ? 32 : 8" aria-label="Image or video background"><slot name="media" :close="() => { pictureOpen = false; }" /></PopoverContent>
          </Popover>
        </div>
      </div>
    </template>
    <div v-if="picture" class="inspector-prop"><span>Fit</span>
      <div class="slide-look-line slide-fit-line">
        <div class="inspector-segmented" data-testid="slide-fit-options" role="group" aria-label="Media fit"><button v-for="fit in FITS" :key="fit.value" type="button" :title="fit.hint" :aria-pressed="(picture.fit ?? 'cover') === fit.value" @click="emit('background', { fit: fit.value })"><component :is="fit.icon" v-if="media" :size="14" />{{ fit.label }}</button></div>
        <label v-if="words" class="slide-range" title="Darken the background so the words stay readable"><SunDim :size="15" /><input type="range" min="0" max="1" step="0.01" aria-label="Darken background" :value="darken" @input="emit('background', { overlayOpacity: number($event) })" /><output>{{ Math.round(darken * 100) }}%</output></label>
      </div>
    </div>
    <SlideVideoRow v-if="item.background?.kind === 'video'" :background="item.background" :listening="listening" @change="emit('background', $event)" @listen="emit('listen', $event)" />
  </div>
</template>
