<script setup lang="ts">
import { computed, ref } from 'vue';
import { Check, ChevronDown, Grid2X2, X } from 'lucide-vue-next';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { backgroundCss } from '@/lib/background-art';
import { BACKGROUND_GROUPS, matchesBackgroundPreset, backgroundPresets, presetBackground, type BackgroundPreset } from '@/lib/background-presets';
import type { Background } from '@/types';

/** `inline`: the quick styles and the button for all of them share one line. `beside`: the
 * gallery opens to the left of this element, so a preview above the button stays in sight. */
const props = withDefaults(defineProps<{ modelValue?: Background; disabled?: boolean; label?: string; inline?: boolean; beside?: HTMLElement | null }>(), { label: 'Slide backgrounds' });
const emit = defineEmits<{ 'update:modelValue': [background: Background] }>();
const open = ref(false);
const essentials = backgroundPresets.filter(preset => preset.group === 'Essentials');
const current = computed(() => backgroundPresets.find(preset => matchesBackgroundPreset(props.modelValue, preset)));
const sample = (preset: BackgroundPreset) => backgroundCss(preset.gradient, true) ?? preset.color;
function choose(preset: BackgroundPreset) {
  if (!props.disabled) emit('update:modelValue', presetBackground(preset));
}
</script>

<template>
  <div class="background-preset-picker" :class="{ 'is-inline': inline }">
    <div class="background-preset-quick" role="group" aria-label="Background themes">
      <button v-for="preset in essentials" :key="preset.name" type="button" :disabled="disabled" :aria-label="`Use ${preset.name} theme`" :title="preset.name" :aria-pressed="matchesBackgroundPreset(modelValue, preset)" data-selection-swatch :style="{ background: preset.gradient || preset.color }" @click="choose(preset)"><Check v-if="matchesBackgroundPreset(modelValue, preset)" :size="14" /></button>
    </div>
    <Popover v-model:open="open">
      <PopoverTrigger as-child><button type="button" class="background-preset-browse" :disabled="disabled" :aria-label="label"><span v-if="current && current.group !== 'Essentials'" class="background-preset-current" :style="{ background: sample(current) }" aria-hidden="true" /><Grid2X2 v-else-if="!inline" :size="14" /><span>{{ current && current.group !== 'Essentials' ? current.name : inline ? 'More' : 'More backgrounds' }}</span><ChevronDown :size="14" /></button></PopoverTrigger>
      <PopoverContent class="background-preset-gallery" :side="beside ? 'left' : 'top'" align="end" :reference="beside ?? undefined" :side-offset="beside ? 32 : 8">
        <div class="background-preset-heading"><div><h3>{{ label }}</h3><p>{{ backgroundPresets.length }} styles · Select to preview</p></div><button type="button" aria-label="Close backgrounds" @click="open = false"><X :size="16" /></button></div>
        <div class="background-preset-scroll">
          <section v-for="group in BACKGROUND_GROUPS" :key="group" :aria-label="`${group} backgrounds`">
            <h4>{{ group }}</h4>
            <div class="background-preset-grid">
              <button v-for="preset in backgroundPresets.filter(item => item.group === group)" :key="preset.name" type="button" :disabled="disabled" :aria-label="`Apply ${preset.name} background`" :aria-pressed="matchesBackgroundPreset(modelValue, preset)" data-selection-swatch @click="choose(preset)">
                <span class="background-preset-sample" aria-hidden="true"><span :style="{ background: sample(preset) }" /><i v-if="matchesBackgroundPreset(modelValue, preset)"><Check :size="12" /></i></span>
                <span class="background-preset-name">{{ preset.name }}</span>
              </button>
            </div>
          </section>
        </div>
        <p class="background-preset-footer">Built in. Ready to use offline.</p>
      </PopoverContent>
    </Popover>
  </div>
</template>

<style scoped>
.background-preset-picker { min-width:0; display:grid; gap:10px; }
.background-preset-quick { display:flex; flex-wrap:wrap; gap:7px; }
.background-preset-quick button { width:28px; height:28px; display:grid; place-items:center; padding:0; border:1px solid #ffffff24; border-radius:6px; color:white; cursor:pointer; }
.background-preset-quick button[aria-pressed=true] { outline:2px solid var(--accent); outline-offset:2px; }
button.background-preset-browse { display:flex; align-items:center; gap:8px; width:100%; min-height:34px; padding:7px 9px; border:1px solid var(--border-hair); border-radius:7px; background:var(--surface-2); color:var(--text-primary); font:inherit; font-size:11px; cursor:pointer; }
.background-preset-browse>span:not(.background-preset-current) { flex:1; text-align:left; }
.is-inline { display:flex; align-items:center; gap:8px; }
.is-inline .background-preset-quick { flex:none; flex-wrap:nowrap; gap:5px; }
.is-inline .background-preset-quick button { width:26px; height:26px; }
.is-inline button.background-preset-browse { width:auto; min-width:0; min-height:32px; padding:5px 8px; gap:6px; }
.is-inline .background-preset-browse>span:not(.background-preset-current) { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.background-preset-browse>svg { color:var(--text-muted); flex-shrink:0; }
.background-preset-current { width:20px; height:16px; border:1px solid #ffffff26; border-radius:4px; flex-shrink:0; }
:global(.background-preset-gallery[data-slot=popover-content]) { width:min(444px,calc(100vw - 24px)); padding:0; gap:0; overflow:hidden; background:var(--overlay-surface); border:1px solid var(--border-glow); border-radius:var(--radius-menu); box-shadow:var(--shadow-menu); transition-property:opacity,transform; }
.background-preset-heading { display:flex; align-items:center; justify-content:space-between; padding:14px 14px 12px 16px; gap:12px; flex-shrink:0; border-bottom:1px solid var(--border-hair); }
.background-preset-heading h3 { margin:0; font-size:13px; font-weight:600; color:var(--text-primary); }
.background-preset-heading p { margin:4px 0 0; font-size:11px; color:var(--text-muted); }
.background-preset-heading button { display:grid; place-items:center; width:32px; height:32px; border:0; padding:0; border-radius:7px; background:transparent; color:var(--text-muted); flex-shrink:0; cursor:pointer; }
.background-preset-scroll { flex-shrink:1; min-height:0; max-height:min(500px,62vh); overflow-y:auto; overscroll-behavior:contain; scrollbar-width:thin; padding:14px 16px; display:grid; gap:18px; }
.background-preset-scroll h4 { margin:0 0 10px; font-size:11px; font-weight:500; color:var(--text-muted); }
.background-preset-grid { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px 10px; }
.background-preset-grid button { display:grid; gap:6px; min-width:0; padding:0; border:0; border-radius:6px; background:transparent; color:var(--text-muted); text-align:left; cursor:pointer; }
.background-preset-sample { position:relative; display:block; width:100%; aspect-ratio:16/9; border-radius:6px; overflow:hidden; }
.background-preset-sample>span { position:absolute; inset:0; transition:transform .5s cubic-bezier(.2,.7,.2,1); }
.background-preset-sample::after { content:''; position:absolute; inset:0; border:1px solid #ffffff1f; border-radius:inherit; pointer-events:none; }
.background-preset-sample i { position:absolute; right:4px; bottom:4px; display:grid; place-items:center; width:18px; height:18px; background:var(--accent); color:#182013; border-radius:50%; }
.background-preset-name { font-size:11px; line-height:1.4; }
.background-preset-grid button[aria-pressed=true] .background-preset-sample { outline:2px solid var(--accent); outline-offset:2px; }
.background-preset-grid button[aria-pressed=true] .background-preset-name { color:var(--accent); }
.background-preset-grid button:not(:disabled):hover .background-preset-sample::after { border-color:#ffffff60; }
.background-preset-grid button:not(:disabled):hover .background-preset-sample>span { transform:scale(1.06); }
@media (prefers-reduced-motion:reduce) { .background-preset-sample>span { transition:none; } }
.background-preset-footer { margin:0; padding:10px 16px; font-size:10px; color:var(--text-muted); border-top:1px solid var(--border-hair); flex-shrink:0; }
button:focus-visible { outline:2px solid var(--accent); outline-offset:3px; }
button:disabled { opacity:.4; cursor:not-allowed; }
</style>
