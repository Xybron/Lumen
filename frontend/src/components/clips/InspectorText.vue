<script setup lang="ts">
import { AlignCenter, AlignLeft, AlignRight, Minus, Plus } from 'lucide-vue-next';
import type { ClipTimelineItem } from '../../../../shared/clips';
import { TEXT_BACKGROUNDS, TEXT_COLOURS, TEXT_FONTS } from '@/lib/clip-editor';

// A title, lower third or verse. Typing shows on the picture at once.
defineProps<{ item: ClipTimelineItem; disabled: boolean }>();
const emit = defineEmits<{ patch: [patch: Partial<ClipTimelineItem>]; live: [patch: Partial<ClipTimelineItem>]; settle: [] }>();
const WEIGHTS = { inter: 700, montserrat: 900, serif: 600, mono: 600, arial: 700 } as const;
const ALIGN = [{ id: 'left', label: 'Align left', icon: AlignLeft }, { id: 'center', label: 'Align centre', icon: AlignCenter }, { id: 'right', label: 'Align right', icon: AlignRight }] as const;
const text = (event: Event) => (event.target as HTMLTextAreaElement).value;
</script>

<template>
  <div class="short-options">
    <textarea class="short-input" rows="3" maxlength="2000" aria-label="Overlay text" data-text-input :value="item.text" :disabled="disabled" @input="emit('live', { text: text($event) })" @change="emit('settle')" />
    <div class="short-row"><span>Font</span>
      <div class="short-segments" role="group" aria-label="Font">
        <button v-for="font in TEXT_FONTS" :key="font.id" type="button" :aria-pressed="item.font === font.id" :disabled="disabled" @click="emit('patch', { font: font.id, fontWeight: WEIGHTS[font.id] })">{{ font.label }}</button>
      </div>
    </div>
    <div class="short-row"><span>Size</span>
      <div class="short-stepper">
        <button type="button" aria-label="Smaller text" :disabled="disabled || item.fontSize <= 12" @click="emit('patch', { fontSize: Math.max(12, item.fontSize - 4) })"><Minus :size="13" /></button>
        <output aria-live="polite">{{ item.fontSize }}</output>
        <button type="button" aria-label="Larger text" :disabled="disabled || item.fontSize >= 300" @click="emit('patch', { fontSize: Math.min(300, item.fontSize + 4) })"><Plus :size="13" /></button>
      </div>
    </div>
    <div class="short-row"><span>Colour</span>
      <div class="short-swatches" role="group" aria-label="Text colour">
        <button v-for="colour in TEXT_COLOURS" :key="colour" type="button" class="shorts-swatch" data-selection-swatch :style="{ background: colour }" :aria-pressed="item.color.toLowerCase() === colour" :aria-label="`Text colour ${colour}`" :disabled="disabled" @click="emit('patch', { color: colour })" />
        <label class="nle-colour nle-colour-any" :class="{ 'is-custom': !TEXT_COLOURS.includes(item.color.toLowerCase() as (typeof TEXT_COLOURS)[number]) }" title="Any colour"><input type="color" :value="item.color.slice(0, 7)" aria-label="Custom text colour" :disabled="disabled" @change="emit('patch', { color: ($event.target as HTMLInputElement).value })" /></label>
      </div>
    </div>
    <div class="short-row"><span>Fill</span>
      <div class="short-segments" role="group" aria-label="Text background">
        <button v-for="fill in TEXT_BACKGROUNDS" :key="fill.value" type="button" :aria-pressed="item.background.toLowerCase() === fill.value" :disabled="disabled" @click="emit('patch', { background: fill.value })">{{ fill.label }}</button>
      </div>
    </div>
    <div class="short-row"><span>Align</span>
      <div class="short-segments" role="group" aria-label="Text alignment">
        <button v-for="align in ALIGN" :key="align.id" type="button" :aria-pressed="item.align === align.id" :aria-label="align.label" :disabled="disabled" @click="emit('patch', { align: align.id })"><component :is="align.icon" :size="14" /></button>
      </div>
    </div>
  </div>
</template>
