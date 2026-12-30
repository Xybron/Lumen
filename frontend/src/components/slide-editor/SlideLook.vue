<script setup lang="ts">
import { computed, ref } from 'vue';
import { useElementBounding } from '@vueuse/core';
import { AlignCenter, AlignLeft, AlignRight, Crop, Image, List, Maximize, MoveHorizontal, PanelTop, Quote, SunDim, Type } from 'lucide-vue-next';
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
const SIZES = [['sm', 'S', 'Small'], ['md', 'M', 'Medium'], ['lg', 'L', 'Large'], ['xl', 'XL', 'Extra large'], ['2xl', '2XL', 'Largest']] as const;
const ALIGNMENTS = [{ value: 'left', label: 'Align left', icon: AlignLeft }, { value: 'center', label: 'Align center', icon: AlignCenter }, { value: 'right', label: 'Align right', icon: AlignRight }] as const;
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
const rows = ref<HTMLElement | null>(null), { left } = useElementBounding(rows), beside = computed(() => left.value > 360 ? rows.value : null);
const type = (patch: NonNullable<Item['typography']>) => emit('change', { typography: { ...props.item.typography, ...patch } });
const number = (event: Event) => Number((event.target as HTMLInputElement).value);
</script>

<template>
  <div ref="rows" class="slide-rows">
    <template v-if="words">
      <div class="inspector-prop"><span>Layout</span>
        <div class="inspector-segmented" data-testid="slide-layout-options" role="group" aria-label="Slide layout"><button v-for="layout in LAYOUTS" :key="layout.value" type="button" :aria-pressed="(item.layout ?? 'general') === layout.value" :title="layout.hint" @click="emit('change', { layout: layout.value })"><component :is="layout.icon" :size="14" />{{ layout.label }}</button></div>
      </div>
      <div class="inspector-prop"><span>Text</span>
        <div class="slide-look-line slide-type-line">
          <div class="inspector-segmented" role="group" aria-label="Text size"><button v-for="[size, short, label] in SIZES" :key="size" type="button" :aria-label="label" :title="label" :aria-pressed="(item.typography?.size ?? 'lg') === size" @click="type({ size })">{{ short }}</button></div>
          <div class="inspector-segmented" role="group" aria-label="Text alignment"><button v-for="align in ALIGNMENTS" :key="align.value" type="button" :aria-label="align.label" :title="align.label" :aria-pressed="(item.typography?.align ?? 'center') === align.value" @click="type({ align: align.value })"><component :is="align.icon" :size="15" /></button></div>
          <select class="inspector-select" aria-label="Text weight" title="Text weight" :value="item.typography?.weight ?? 500" @change="type({ weight: number($event) })"><option :value="400">Regular</option><option :value="500">Medium</option><option :value="600">Semibold</option><option :value="700">Bold</option></select>
        </div>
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
