<script setup lang="ts">
import { computed, watch } from 'vue';
import { ChevronDown } from 'lucide-vue-next';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { usePickerPopover } from '@/composables/usePickerPopover';
import { fontNames } from '@/lib/fonts';
import { fontById } from '../../../../shared/fonts.js';
import FontList from './FontList.vue';

/** The one font chooser of Lumen. */
const props = withDefaults(defineProps<{ label: string; value: string | null; disabled?: boolean; empty?: string }>(), { empty: 'Mixed' });
const emit = defineEmits<{ change: [font: string]; preview: [font: string | null] }>();
const { trigger, open, place } = usePickerPopover(262);
const font = computed(() => props.value === null ? undefined : fontById(props.value));
const name = computed(() => props.value === null ? props.empty : font.value?.name ?? 'Unknown font');
watch(open, value => { if (!value) emit('preview', null); });
</script>

<template>
  <Popover v-model:open="open">
    <PopoverTrigger as-child><button ref="trigger" type="button" class="font-trigger" :disabled="disabled" :aria-label="`${label}: ${name}`" :title="name"><span :style="font && font.id !== 'dseg7-classic' ? { fontFamily: fontNames(font.id), fontSize: `${font.scale}em` } : undefined">{{ name }}</span><ChevronDown :size="14" /></button></PopoverTrigger>
    <PopoverContent class="font-popover" align="start" v-bind="place" :aria-label="label"><FontList :value="value" @choose="emit('change', $event)" @preview="emit('preview', $event)" /></PopoverContent>
  </Popover>
</template>

<style scoped>
.font-trigger { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-width: 0; height: 32px; padding: 0 8px 0 10px; border: 1px solid transparent; border-radius: 6px; background: var(--surface-2); color: var(--text-primary); font-size: 13px; text-align: left; cursor: pointer; transition: border-color .12s ease; }
.font-trigger:hover:not(:disabled), .font-trigger[data-state="open"] { border-color: var(--border-glow); }
.font-trigger:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.font-trigger:disabled { opacity: .5; cursor: default; }
.font-trigger > span { min-width: 0; line-height: 30px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.font-trigger > svg { flex: none; color: var(--text-muted); }
:global(.font-popover[data-slot=popover-content]) { width: 404px; padding: 0; gap: 0; overflow: hidden; background: var(--overlay-surface); border: 1px solid var(--border-glow); border-radius: var(--radius-menu); box-shadow: var(--shadow-menu); }
@media (pointer: coarse) { .font-trigger { height: 40px; } }
</style>
