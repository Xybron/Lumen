<script setup lang="ts">
import { computed } from 'vue';
import { MoveHorizontal, UnfoldVertical } from 'lucide-vue-next';
import NumberField from '@/components/text/NumberField.vue';
import TextEffects from '@/components/text/TextEffects.vue';
import TextSettings from '@/components/text/TextSettings.vue';
import { fitOf, softShadow } from '@/lib/presentation-slide';
import { changeLook, isSet, lookValues, resetLook, settableTexts, slideTexts, type SlideTextRole, type SlideTextTarget } from '@/lib/slide-text';
import type { Item, TextLook, Typography } from '@/types';

/** How the words of a slide look: all of them, or only the one that is chosen here or in the preview. */
const props = defineProps<{ item: Item; target: SlideTextTarget; prayerLabel?: string; disabled?: boolean }>();
const emit = defineEmits<{ change: [typography: Typography]; target: [target: SlideTextTarget]; preview: [font: string | null] }>();
const NAMES: Record<SlideTextRole, string> = { label: 'Number', title: 'Title', body: 'Body', reference: 'Reference' };
const OUTLINE = { color: '#000000', width: 2 };

const type = computed(() => props.item.typography ?? {}), all = computed(() => props.target === 'all');
const texts = computed(() => settableTexts(props.item, props.prayerLabel));
const look = computed(() => lookValues(all.value ? texts.value : texts.value.filter(text => text.role === props.target)));
const targets = computed<{ id: SlideTextTarget; name: string }[]>(() => [{ id: 'all', name: 'All' }, ...texts.value.map(({ role }) => ({ id: role, name: NAMES[role] }))]);
const identity = computed(() => `${props.item.id}:${props.target}`);
/** Texts that do not fit are drawn smaller, all by the same share. Without a word about it, the size would seem to do nothing. */
const fit = computed(() => fitOf(props.item, props.prayerLabel)), drawnSize = computed(() => Math.round((look.value.fontSize ?? 0) * fit.value));
const shadow = computed(() => type.value.textShadow === null ? undefined : type.value.textShadow ?? softShadow(texts.value.some(text => text.role === 'title') ? 'title' : 'body'));
const changed = computed(() => !all.value ? !!type.value[props.target as SlideTextRole]
  : ['verticalAlign', 'width', 'gap', 'textStroke', 'textShadow'].some(key => type.value[key as keyof Typography] !== undefined)
    || JSON.stringify(slideTexts(props.item, props.prayerLabel)) !== JSON.stringify(slideTexts({ ...props.item, typography: {} }, props.prayerLabel)));

const change = (patch: Partial<TextLook>) => emit('change', changeLook(props.item, props.target, patch, props.prayerLabel));
const block = (patch: Typography) => emit('change', { ...JSON.parse(JSON.stringify(type.value)), ...patch });
const auto = (key: keyof TextLook) => !isSet(props.item.typography, key);
</script>

<template>
  <div class="slide-text-panel">
    <div class="slide-text-heading"><h3>Text</h3><span v-if="fit < .995" title="Your texts are drawn smaller together, so all of them fit the slide">Shrunk to fit: {{ drawnSize }} px</span><button v-if="changed && !disabled" type="button" class="slide-link" @click="emit('change', resetLook(item, target))">Reset</button></div>
    <div v-if="targets.length > 2" class="inspector-segmented slide-text-targets" role="group" aria-label="Text to change"><button v-for="entry in targets" :key="entry.id" type="button" :aria-pressed="target === entry.id" @click="emit('target', entry.id)">{{ entry.name }}</button></div>
    <TextSettings :key="target" :look="look" :identity="identity" :auto="auto" :vertical="type.verticalAlign ?? 'middle'" :vertical-disabled="!all" :disabled="disabled" :sizes="[8, 400]" :lines="[.5, 3]" :spacing="[-20, 100]"
      @change="change" @toggle="key => change({ [key]: !look[key] })" @vertical="verticalAlign => block({ verticalAlign })" @preview="emit('preview', $event)" />
    <template v-if="all">
      <div class="inspector-pair">
        <div class="slide-text-setting"><span>Text width</span><NumberField :icon="MoveHorizontal" label="Text width" :value="type.width ?? null" empty="Auto" :identity="identity" :min="20" :max="100" :digits="0" unit="%" :disabled="disabled" @change="width => block({ width })" /></div>
        <div class="slide-text-setting"><span>Gap</span><NumberField :icon="UnfoldVertical" label="Gap between texts" :value="type.gap ?? 24 * (type.scale ?? 1)" :identity="identity" :min="0" :max="300" :digits="0" unit="px" :disabled="disabled" @change="gap => block({ gap })" /></div>
      </div>
      <TextEffects :stroke="type.textStroke" :shadow="shadow" :soft="type.textShadow === undefined" :identity="identity" :disabled="disabled"
        @switch="(effect, on) => block(effect === 'textStroke' ? { textStroke: on ? OUTLINE : undefined } : { textShadow: on ? undefined : null })"
        @stroke="patch => block({ textStroke: { ...OUTLINE, ...type.textStroke, ...patch } })" @shadow="patch => block({ textShadow: { ...shadow!, ...patch } })" />
    </template>
  </div>
</template>

<style scoped>
.slide-text-panel { display: grid; gap: var(--text-gap, 8px); min-width: 0; }
.slide-text-heading { display: flex; align-items: center; gap: 8px; min-height: 24px; }
.slide-text-heading > h3 { margin: 0; color: var(--text-primary); font-size: 12px; font-weight: 550; }
.slide-text-heading > span { min-width: 0; overflow: hidden; color: var(--status-pending); font-size: 10px; text-overflow: ellipsis; white-space: nowrap; }
.slide-text-heading > button { margin-left: auto; font-size: 11px; }
.slide-text-targets.inspector-segmented { margin: 0; }
.slide-text-targets.inspector-segmented > button { flex: 1 1 auto; min-height: 26px; padding: 4px 5px; }
.slide-text-setting { display: grid; gap: 5px; min-width: 0; }
.slide-text-setting > span { color: var(--text-muted); font-size: 10px; line-height: 14px; }
@media (pointer: coarse) { .slide-text-targets.inspector-segmented > button { min-height: 40px; } }
</style>
