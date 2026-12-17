<script setup lang="ts">
import { computed, reactive, ref, useId, watch } from 'vue';
import { Check, Clock3, RefreshCw, SlidersHorizontal, Type } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { SkeletonIndicator } from '@/components/ui/skeleton';
import { useContentStore } from '@/stores/content';
import { useIdentityStore } from '@/stores/identity';
import type { Settings } from '@/types';
import { Notice } from '@/components/ui/notice';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ (e: 'update:open', v: boolean): void }>();
const content = useContentStore(), identity = useIdentityStore();
const formId = useId();
type DraftNumber = string | number;
const draft = reactive<{ duration: DraftNumber; transition: DraftNumber; warning: DraftNumber; countdown: DraftNumber; font: string; scale: number }>({ duration: '', transition: '', warning: '', countdown: '', font: '', scale: 1 });
const baseline = ref(''), error = ref(''), busy = ref(false);
const fonts = [{ value: 'Inter', label: 'Inter · Lumen default' }, { value: 'system-ui', label: 'System · This device' }, { value: 'Georgia', label: 'Georgia · Serif' }, { value: 'JetBrains Mono', label: 'JetBrains Mono · Monospace' }];
const customFont = computed(() => !!draft.font && !fonts.some(font => font.value === draft.font));
function fingerprint(settings: Settings) { return JSON.stringify([settings.defaultDurationMs, settings.transitionMs, settings.warningAtMs, settings.countdownAtMs, settings.fontFamily, settings.globalFontScale]); }
function reset() {
  const settings = content.content.settings;
  Object.assign(draft, { duration: String(settings.defaultDurationMs / 1000), transition: String(settings.transitionMs), warning: String(settings.warningAtMs / 1000), countdown: String(settings.countdownAtMs / 1000), font: settings.fontFamily, scale: settings.globalFontScale });
  baseline.value = fingerprint(settings); error.value = '';
}
// Opening starts a draft. Background refreshes must not erase an in-progress edit.
watch(() => props.open, open => { if (open) reset(); }, { immediate: true });
const changedElsewhere = computed(() => !!baseline.value && fingerprint(content.content.settings) !== baseline.value);
function number(value: DraftNumber, minimum: number, multiplier = 1) {
  // Native number inputs emit numbers when valid and an empty string while editing.
  if (typeof value === 'string' && !value.trim()) return null;
  const parsed = Number(value), scaled = Math.round(parsed * multiplier);
  return Number.isFinite(parsed) && parsed >= minimum && Number.isSafeInteger(scaled) ? scaled : null;
}
const settings = computed<Settings | null>(() => {
  const defaultDurationMs = number(draft.duration, 1, 1000), transitionMs = number(draft.transition, 0), warningAtMs = number(draft.warning, 0, 1000), countdownAtMs = number(draft.countdown, 0, 1000);
  if (defaultDurationMs === null || transitionMs === null || warningAtMs === null || countdownAtMs === null || !draft.font.trim() || !Number.isFinite(draft.scale) || draft.scale < .6 || draft.scale > 1.6) return null;
  return { defaultDurationMs, transitionMs, warningAtMs, countdownAtMs, fontFamily: draft.font, globalFontScale: draft.scale };
});
const dirty = computed(() => !settings.value || fingerprint(settings.value) !== baseline.value);
const scaleLabel = computed(() => Number.isFinite(draft.scale) ? `${draft.scale.toFixed(2)}×` : 'Choose a scale');
function updateOpen(open: boolean) { if (!busy.value) emit('update:open', open); }
async function save() {
  if (busy.value || content.saving || !identity.can('*', 'author')) return;
  error.value = '';
  if (!settings.value) { error.value = 'Use a duration of at least 1 second, non-negative timings, and a font scale from 0.60× to 1.60×.'; return; }
  if (changedElsewhere.value) { error.value = 'These defaults changed while you were editing. Reload the latest values before saving.'; return; }
  const userId = identity.me?.id, submitted = { ...settings.value };
  busy.value = true;
  try {
    const saved = await content.updateSettings(submitted);
    if (identity.me?.id !== userId || !props.open) return;
    if (saved) { baseline.value = fingerprint(submitted); emit('update:open', false); }
    else error.value = 'Your changes could not be saved. They are still here. Check the connection or reload the latest defaults before trying again.';
  } catch (cause) { if (identity.me?.id === userId && props.open) error.value = cause instanceof Error ? cause.message : 'Your changes could not be saved. Please try again.'; }
  finally { busy.value = false; }
}
</script>

<template>
  <Dialog :open="open" @update:open="updateOpen">
    <DialogContent layout="structured" class="presentation-defaults-dialog" :show-close-button="!busy" @escape-key-down="busy && $event.preventDefault()" @interact-outside="busy && $event.preventDefault()">
      <DialogHeader class="dialog-heading">
        <span class="dialog-heading-icon" aria-hidden="true"><SlidersHorizontal :size="19" :stroke-width="1.6" /></span>
        <div class="dialog-heading-copy"><DialogTitle>Presentation defaults</DialogTitle><DialogDescription>Timing and typography for presentations on this station.</DialogDescription></div>
      </DialogHeader>
      <form :id="formId" class="dialog-body presentation-defaults-content" :aria-busy="busy" @submit.prevent="save">
        <section class="presentation-defaults-section" :aria-labelledby="`${formId}-timing`">
          <div class="presentation-defaults-section-heading"><Clock3 :size="15" aria-hidden="true" /><h3 :id="`${formId}-timing`">Timing</h3></div>
          <div class="presentation-defaults-group">
            <label class="presentation-defaults-row">
              <span class="presentation-defaults-label"><span>Default duration</span><small :id="`${formId}-duration-help`">Starting duration for a new slide.</small></span>
              <span data-field-group class="presentation-defaults-number"><input v-model="draft.duration" aria-label="Default duration (s)" :aria-describedby="`${formId}-duration-help`" type="number" min="1" step="any" required :disabled="busy" /><span aria-hidden="true">s</span></span>
            </label>
            <label class="presentation-defaults-row">
              <span class="presentation-defaults-label"><span>Transition</span><small :id="`${formId}-transition-help`">Set to 0 for an immediate change.</small></span>
              <span data-field-group class="presentation-defaults-number"><input v-model="draft.transition" aria-label="Transition (ms)" :aria-describedby="`${formId}-transition-help`" type="number" min="0" step="1" required :disabled="busy" /><span aria-hidden="true">ms</span></span>
            </label>
            <label class="presentation-defaults-row">
              <span class="presentation-defaults-label"><span>Warning at</span><small :id="`${formId}-warning-help`">Time remaining when the warning appears.</small></span>
              <span data-field-group class="presentation-defaults-number"><input v-model="draft.warning" aria-label="Warning at (s)" :aria-describedby="`${formId}-warning-help`" type="number" min="0" step="any" required :disabled="busy" /><span aria-hidden="true">s</span></span>
            </label>
            <label class="presentation-defaults-row">
              <span class="presentation-defaults-label"><span>Countdown at</span><small :id="`${formId}-countdown-help`">Time remaining when the countdown appears.</small></span>
              <span data-field-group class="presentation-defaults-number"><input v-model="draft.countdown" aria-label="Countdown at (s)" :aria-describedby="`${formId}-countdown-help`" type="number" min="0" step="any" required :disabled="busy" /><span aria-hidden="true">s</span></span>
            </label>
          </div>
        </section>
        <section class="presentation-defaults-section" :aria-labelledby="`${formId}-type`">
          <div class="presentation-defaults-section-heading"><Type :size="15" aria-hidden="true" /><h3 :id="`${formId}-type`">Typography</h3></div>
          <div class="presentation-defaults-group">
            <label class="presentation-defaults-row presentation-defaults-font">
              <span class="presentation-defaults-label"><span>Font family</span><small>The default typeface for your slides.</small></span>
              <select v-model="draft.font" aria-label="Font family" :disabled="busy"><option v-if="customFont" :value="draft.font">{{ draft.font }} · Current font</option><option v-for="font in fonts" :key="font.value" :value="font.value">{{ font.label }}</option></select>
            </label>
            <label class="presentation-defaults-scale">
              <span class="presentation-defaults-scale-heading"><span>Font scale</span><output :for="`${formId}-scale`">{{ scaleLabel }}</output></span>
              <input :id="`${formId}-scale`" aria-label="Font scale" v-model.number="draft.scale" :style="{ '--scale-progress': `${Math.max(0, Math.min(100, (draft.scale - .6) * 100))}%` }" type="range" min="0.6" max="1.6" step="0.05" :disabled="busy" />
              <span class="presentation-defaults-range-labels"><small>Smaller · 0.60×</small><small>Larger · 1.60×</small></span>
            </label>
          </div>
          <div class="presentation-defaults-preview" aria-label="Font preview"><span>Font preview</span><p :style="{ fontFamily: draft.font, fontSize: `${22 * (Number.isFinite(draft.scale) ? draft.scale : 1)}px` }">Welcome to our service</p></div>
        </section>
        <div v-if="changedElsewhere && !busy" class="presentation-defaults-warning" role="status"><p>These defaults were updated elsewhere. Your draft has been kept.</p><button type="button" class="dialog-action" @click="reset"><RefreshCw :size="14" />Reload latest defaults</button></div>
        <Notice v-if="error" class="presentation-defaults-error" :message="error" />
      </form>
      <div class="dialog-actions presentation-defaults-footer">
        <button type="button" class="dialog-action dialog-action-quiet" :disabled="busy" @click="updateOpen(false)">Cancel</button>
        <button type="submit" :form="formId" class="dialog-action dialog-action-primary" :disabled="busy || content.saving || !settings || !dirty || changedElsewhere || !identity.can('*', 'author')"><SkeletonIndicator v-if="busy" /><Check v-else :size="14" />{{ busy ? 'Saving…' : 'Save defaults' }}</button>
      </div>
    </DialogContent>
  </Dialog>
</template>

<style>
.presentation-defaults-dialog { width: 600px; }
.presentation-defaults-content.dialog-body { display: flex; flex-direction: column; gap: 20px; padding-block: 16px; }
.presentation-defaults-section { display: grid; gap: 10px; min-width: 0; }
.presentation-defaults-section-heading { display: flex; align-items: center; gap: 8px; color: var(--text-muted); }
.presentation-defaults-section-heading h3 { margin: 0; color: var(--text-primary); font-size: 12px; font-weight: 550; }
.presentation-defaults-group { border: 1px solid var(--border-hair); border-radius: 10px; background: var(--surface-2); min-width: 0; }
.presentation-defaults-row { display: flex; align-items: center; justify-content: space-between; gap: 20px; padding: 10px 14px; min-width: 0; }
.presentation-defaults-row + .presentation-defaults-row, .presentation-defaults-scale { border-top: 1px solid var(--border-hair); }
.presentation-defaults-label { display: grid; gap: 4px; flex: 1; min-width: 0; color: var(--text-primary); font-size: 12px; line-height: 1.4; }
.presentation-defaults-dialog small { color: var(--text-muted); font-size: 11px; line-height: 1.55; font-weight: 400; overflow-wrap: anywhere; }
.presentation-defaults-number { display: flex; align-items: center; flex: 0 0 104px; min-width: 0; border: 1px solid var(--border-glow); border-radius: 6px; background: var(--surface-1); transition: border-color .15s, box-shadow .15s; }
.presentation-defaults-number input { width: 100%; min-width: 0; min-height: 36px; padding: 7px 4px 7px 10px; background: transparent; border: 0; box-shadow: none; color: var(--text-primary); font-size: 12px; line-height: 20px; font-variant-numeric: tabular-nums; }
.presentation-defaults-number > span { padding-right: 10px; color: var(--text-subtle); font-size: 11px; }
.presentation-defaults-number:focus-within { border-color: var(--field-focus-border); box-shadow: var(--field-focus-ring); }
.presentation-defaults-number input:focus-visible { outline: none; }
.presentation-defaults-font select { width: 230px; max-width: 100%; min-width: 0; min-height: 36px; padding: 8px 38px 8px 11px; border: 1px solid var(--border-glow); border-radius: 6px; background-color: var(--surface-1); color: var(--text-primary); font: inherit; font-size: 12px; }
.presentation-defaults-font select:focus-visible { outline: none; border-color: var(--field-focus-border); box-shadow: var(--field-focus-ring); }
.presentation-defaults-dialog input:disabled, .presentation-defaults-dialog select:disabled { opacity: .5; cursor: not-allowed; }
.presentation-defaults-scale { display: grid; gap: 8px; padding: 12px 14px; min-width: 0; font-size: 12px; color: var(--text-primary); }
.presentation-defaults-scale-heading, .presentation-defaults-range-labels { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
.presentation-defaults-scale output { padding: 3px 7px; border: 1px solid var(--border-hair); border-radius: 5px; background: var(--surface-1); color: var(--text-muted); font-size: 11px; font-variant-numeric: tabular-nums; }
.presentation-defaults-scale input { appearance: none; width: 100%; min-width: 0; height: 18px; background: transparent; cursor: pointer; accent-color: var(--accent); }
.presentation-defaults-scale input::-webkit-slider-runnable-track { height: 4px; border-radius: 4px; background: linear-gradient(to right, var(--accent) var(--scale-progress), var(--surface-3) var(--scale-progress)); }
.presentation-defaults-scale input::-webkit-slider-thumb { appearance: none; width: 14px; height: 14px; margin-top: -5px; border: 2px solid var(--accent); border-radius: 50%; background: var(--accent); box-shadow: 0 1px 4px #0005; }
.presentation-defaults-scale input::-moz-range-track { height: 4px; border-radius: 4px; background: var(--surface-3); }
.presentation-defaults-scale input::-moz-range-progress { height: 4px; border-radius: 4px; background: var(--accent); }
.presentation-defaults-scale input::-moz-range-thumb { width: 12px; height: 12px; border: 1px solid var(--accent); border-radius: 50%; background: var(--accent); }
.presentation-defaults-scale input:focus-visible { outline: 2px solid var(--accent); outline-offset: 4px; border-radius: 3px; }
.presentation-defaults-preview { padding: 12px 14px; background: var(--surface-1); border: 1px solid var(--border-hair); border-radius: 9px; overflow-wrap: anywhere; }
.presentation-defaults-preview > span { font-size: 10px; color: var(--text-subtle); }
.presentation-defaults-preview p { font-weight: 400; line-height: 1.4; color: var(--text-primary); margin: 10px 0 0; }
.presentation-defaults-warning { display: grid; justify-items: start; gap: 10px; padding: 13px 15px; background: var(--status-pending-fill); border: 1px solid var(--status-pending-border); border-radius: 8px; color: var(--status-pending); font-size: 12px; line-height: 1.6; }
.presentation-defaults-error { font-size: 12px; line-height: 1.6; color: var(--status-live); margin: 0; }
@media (max-width: 540px) { .presentation-defaults-row { gap: 12px; padding: 13px; }.presentation-defaults-font { flex-direction: column; align-items: stretch; gap: 10px; }.presentation-defaults-font select { width: 100%; }.presentation-defaults-scale { padding: 13px; }.presentation-defaults-number { flex-basis: 92px; } }
@media (pointer: coarse) { .presentation-defaults-number input, .presentation-defaults-font select { min-height: 44px; font-size: 16px; } }
@media (prefers-reduced-motion: reduce) { .presentation-defaults-number { transition: none; } }
</style>
