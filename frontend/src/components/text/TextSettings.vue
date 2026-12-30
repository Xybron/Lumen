<script setup lang="ts">
import { computed } from 'vue';
import { ArrowLeftRight, ArrowUpDown, Italic, Underline } from 'lucide-vue-next';
import StudioIconChoice from '@/components/studio/StudioIconChoice.vue';
import type { LookValues } from '@/lib/slide-text';
import { TEXT_ALIGNMENTS, TEXT_CASES, VERTICAL_ALIGNMENTS } from '@/lib/studio/text-choices';
import type { TextLook } from '@/types';
import { closestWeight, WEIGHT_NAMES, fontById } from '../../../../shared/fonts.js';
import ColorField from './ColorField.vue';
import FontPicker from './FontPicker.vue';
import NumberField from './NumberField.vue';

/** The text settings of Studio, Scripture, Lyrics and slides: the same rows in the same places.
 * A value of null means that the texts differ; `auto` names those that the layout decides. */
const props = withDefaults(defineProps<{
  look: LookValues; identity: string; pending?: boolean; disabled?: boolean;
  /** Goes in front of every name, where more than one set of these is on a page. */
  label?: string; subject?: string;
  /** Where all texts of a block sit together: shown but fixed while only one of them is being changed. */
  vertical?: 'top' | 'middle' | 'bottom'; verticalDisabled?: boolean; auto?: (key: keyof TextLook) => boolean;
  sizes?: [number, number]; lines?: [number, number]; spacing?: [number, number];
}>(), { subject: 'text', sizes: () => [12, 300], lines: () => [.8, 2.5], spacing: () => [-5, 20] });
const emit = defineEmits<{ change: [patch: Partial<TextLook>, identity: string]; toggle: [key: 'italic' | 'underline']; vertical: [value: 'top' | 'middle' | 'bottom']; preview: [font: string | null] }>();

const name = (part: string) => props.label ? `${props.label} ${part}` : part[0].toUpperCase() + part.slice(1);
const styleName = (part: string) => props.label ? `${part} ${props.label} text` : part;
const empty = (key: keyof TextLook) => props.auto?.(key) ? 'Auto' : 'Mixed';
const patch = (value: Partial<TextLook>, identity = props.identity) => emit('change', value, identity);
/** Only weights the font has: any other would look like one of these. */
const weights = computed(() => (props.look.fontFamily === null ? undefined : fontById(props.look.fontFamily))?.weights ?? Object.keys(WEIGHT_NAMES).map(Number));
const weight = computed(() => props.look.fontWeight === null ? '' : props.look.fontFamily === null ? props.look.fontWeight : closestWeight(props.look.fontFamily, props.look.fontWeight));
const alignments = computed(() => TEXT_ALIGNMENTS.map(option => ({ ...option, label: `Align ${props.subject} ${option.value}` })));
</script>

<template>
  <div class="text-settings">
    <FontPicker :label="name('font')" :value="look.fontFamily" :empty="empty('fontFamily')" :disabled="disabled" @change="patch({ fontFamily: $event })" @preview="emit('preview', $event)" />
    <div class="inspector-pair">
      <select class="inspector-select" :aria-label="name('font weight')" :title="name('font weight')" :value="weight" :disabled="disabled || weights.length < 2 && weight !== ''" @change="patch({ fontWeight: Number(($event.target as HTMLSelectElement).value) })"><option v-if="weight === ''" value="" disabled>{{ empty('fontWeight') }}</option><option v-for="step in weights" :key="step" :value="step">{{ WEIGHT_NAMES[step] }}</option></select>
      <NumberField :label="name('font size')" :value="look.fontSize" :identity="identity" :pending="pending" :disabled="disabled" :min="sizes[0]" :max="sizes[1]" :digits="1" unit="px" @change="(fontSize, target) => patch({ fontSize }, target)" />
    </div>
    <div class="inspector-pair">
      <div class="text-setting"><span>Line height</span><NumberField :icon="ArrowUpDown" :label="name('line height')" :value="look.lineHeight" :empty="empty('lineHeight')" :identity="identity" :pending="pending" :disabled="disabled" :min="lines[0]" :max="lines[1]" :step=".05" unit="×" @change="(lineHeight, target) => patch({ lineHeight }, target)" /></div>
      <div class="text-setting"><span>Letter spacing</span><NumberField :icon="ArrowLeftRight" :label="name('letter spacing')" :value="look.letterSpacing" :empty="empty('letterSpacing')" :identity="identity" :pending="pending" :disabled="disabled" :min="spacing[0]" :max="spacing[1]" :step=".5" unit="px" @change="(letterSpacing, target) => patch({ letterSpacing }, target)" /></div>
    </div>
    <div class="text-choices" :class="{ 'has-vertical': vertical }">
      <StudioIconChoice :options="alignments" :value="look.align" :label="name('text alignment')" :disabled="disabled" @choose="align => patch({ align })" />
      <StudioIconChoice v-if="vertical" :options="VERTICAL_ALIGNMENTS" :value="vertical" label="Vertical text alignment" :disabled="disabled || verticalDisabled" @choose="emit('vertical', $event)" />
      <div class="inspector-segmented is-icons" role="group" :aria-label="name('text style')">
        <button type="button" :aria-label="styleName('Italic')" title="Italic" :aria-pressed="!!look.italic" :disabled="disabled" @click="emit('toggle', 'italic')"><Italic :size="15" /></button>
        <button type="button" :aria-label="styleName('Underline')" title="Underline" :aria-pressed="!!look.underline" :disabled="disabled" @click="emit('toggle', 'underline')"><Underline :size="15" /></button>
      </div>
      <StudioIconChoice :options="TEXT_CASES" :value="look.textTransform" :label="name('text case')" :disabled="disabled" @choose="textTransform => patch({ textTransform })" />
    </div>
    <ColorField :label="name('text color')" :value="look.color" :empty="empty('color')" :identity="identity" :pending="pending" :disabled="disabled" @change="(color, target) => patch({ color }, target)" />
  </div>
</template>

<style scoped>
.text-settings { display: grid; gap: var(--text-gap, 8px); min-width: 0; }
.text-settings :deep(.inspector-segmented) { margin: 0; min-width: 0; }
.text-settings .inspector-select { width: 100%; }
.text-setting { display: grid; gap: 5px; min-width: 0; }
.text-setting > span { color: var(--text-muted); font-size: 10px; line-height: 14px; }
.text-choices { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: var(--text-gap, 8px) 6px; }
.text-choices > * { grid-column: span 3; }
.text-choices > :last-child { grid-column: span 6; }
/* With one row more to fill, its two and four buttons all get the same width. */
.has-vertical > :nth-child(3) { grid-column: span 2; } .has-vertical > :last-child { grid-column: span 4; }
</style>
