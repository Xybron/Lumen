<script setup lang="ts">
import { computed } from 'vue';
import {
  ChevronDown,
  Images,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Settings2,
  Shuffle,
  SkipBack,
  SkipForward,
} from 'lucide-vue-next';
import { useStudioStore } from '@/stores/studio';
import { mediaAssetUrl } from '@/lib/studio/media-library';
import type {
  SlideshowCaptionPosition,
  SlideshowConfig,
  SlideshowFitMode,
  SlideshowIntensity,
  SlideshowMotion,
  SlideshowScrim,
  StudioSource,
} from '../../../../shared/production';

const props = defineProps<{
  source: StudioSource;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  'edit-source': [source: StudioSource];
}>();

const studio = useStudioStore();
const config = computed(() => props.source.slideshow);
const paused = computed(() => !!props.source.playback?.paused);

const motionLabels: Record<SlideshowMotion, string> = {
  'apple-grow': 'Apple Grow',
  grow: 'Slow Grow',
  'pull-out': 'Pull-Out',
  drift: 'Gentle Drift',
  none: 'Crossfade',
};

function patchConfig(patch: Partial<SlideshowConfig>) {
  if (props.disabled) return;
  void studio.updateSourceSlideshow(props.source.id, patch).catch(() => {});
}

function togglePause() {
  if (props.disabled) return;
  const current = props.source.playback ?? { paused: false, restart: 0 };
  void studio.updateSource(props.source.id, {
    playback: { ...current, paused: !current.paused },
  }).catch(() => {});
}

function restart() {
  if (props.disabled) return;
  const current = props.source.playback ?? { paused: false, restart: 0 };
  void studio.updateSource(props.source.id, {
    playback: { ...current, paused: false, restart: current.restart + 1 },
  }).catch(() => {});
}

function step(dir: -1 | 1) {
  if (props.disabled) return;
  void studio.stepSlideshow(props.source.id, dir).catch(() => {});
}

function jumpToSlide(slideId: string) {
  if (props.disabled) return;
  void studio.stepSlideshow(props.source.id, { slideId }).catch(() => {});
}

function toggleLoop() {
  if (props.disabled) return;
  void studio.updateSource(props.source.id, { loop: !props.source.loop }).catch(() => {});
}

function setDurationSec(event: Event) {
  const raw = Number((event.target as HTMLInputElement).value);
  if (!Number.isFinite(raw)) return;
  patchConfig({ durationMs: Math.round(Math.max(3, Math.min(60, raw)) * 1000) });
}

function setTransitionSec(event: Event) {
  const raw = Number((event.target as HTMLInputElement).value);
  if (!Number.isFinite(raw)) return;
  patchConfig({ transitionMs: Math.round(Math.max(0.2, Math.min(4, raw)) * 1000) });
}
</script>

<template>
  <details v-if="config" class="inspector-group slideshow-inspector-panel" data-testid="layer-slideshow-panel" open>
    <summary>
      <ChevronDown :size="12" />
      <span>Slideshow</span>
      <small>{{ config.slides.length }} {{ config.slides.length === 1 ? 'slide' : 'slides' }} · {{ motionLabels[config.motion] }}</small>
    </summary>

    <div class="ss-panel-body">
      <!-- Live Transport + Edit Slides -->
      <div class="ss-transport-row">
        <div class="ss-transport-group" role="group" aria-label="Slideshow playback">
          <button type="button" class="s-icon" :disabled="disabled || config.slides.length < 2" title="Previous slide" aria-label="Previous slide" @click="step(-1)"><SkipBack :size="13" /></button>
          <button type="button" class="s-icon" :class="{ active: !paused }" :disabled="disabled" :title="paused ? 'Play slideshow' : 'Pause slideshow'" :aria-label="paused ? 'Play slideshow' : 'Pause slideshow'" @click="togglePause">
            <Play v-if="paused" :size="13" />
            <Pause v-else :size="13" />
          </button>
          <button type="button" class="s-icon" :disabled="disabled || config.slides.length < 2" title="Next slide" aria-label="Next slide" @click="step(1)"><SkipForward :size="13" /></button>
          <button type="button" class="s-icon" :disabled="disabled" title="Restart from slide 1" aria-label="Restart slideshow" @click="restart"><RotateCcw :size="12" /></button>
        </div>
        <div class="ss-transport-group">
          <button type="button" class="s-icon" :class="{ active: source.loop }" :aria-pressed="source.loop" :disabled="disabled" title="Loop slideshow" aria-label="Loop slideshow" @click="toggleLoop"><Repeat :size="12" /></button>
          <button type="button" class="s-icon" :class="{ active: config.shuffle }" :aria-pressed="config.shuffle" :disabled="disabled" title="Shuffle order" aria-label="Shuffle slides" @click="patchConfig({ shuffle: !config.shuffle })"><Shuffle :size="12" /></button>
        </div>
      </div>

      <!-- Quick Slide Filmstrip to jump live -->
      <div v-if="config.slides.length > 1" class="ss-strip" role="group" aria-label="Jump to slide">
        <button
          v-for="(slide, idx) in config.slides"
          :key="slide.id"
          type="button"
          class="ss-strip-item"
          :title="slide.title?.trim() || `Slide ${idx + 1}`"
          :aria-label="`Jump to slide ${idx + 1}`"
          :disabled="disabled"
          @click="jumpToSlide(slide.id)"
        >
          <img :src="mediaAssetUrl(slide.url)" alt="" loading="lazy" />
          <span>{{ idx + 1 }}</span>
        </button>
      </div>

      <button type="button" class="s-button ss-edit-slides-btn" :disabled="disabled" @click="emit('edit-source', source)">
        <Images :size="12" />
        <span>Edit slides &amp; captions</span>
        <Settings2 :size="11" class="ml-auto" />
      </button>

      <!-- Motion & Pacing -->
      <label class="studio-field">
        Motion
        <select
          aria-label="Inspector slideshow motion"
          :value="config.motion"
          :disabled="disabled"
          @change="patchConfig({ motion: ($event.target as HTMLSelectElement).value as SlideshowMotion })"
        >
          <option value="apple-grow">Apple Grow (Alternating)</option>
          <option value="grow">Slow Grow (Center)</option>
          <option value="pull-out">Slow Pull-Out</option>
          <option value="drift">Gentle Drift</option>
          <option value="none">Crossfade Only</option>
        </select>
      </label>

      <div v-if="config.motion !== 'none'" class="ss-seg-block">
        <span class="ss-sub-label">Intensity</span>
        <div class="ss-seg" role="group" aria-label="Slideshow motion intensity">
          <button
            v-for="level in (['subtle', 'cinematic', 'bold'] as SlideshowIntensity[])"
            :key="level"
            type="button"
            :class="{ active: config.intensity === level }"
            :aria-pressed="config.intensity === level"
            :disabled="disabled"
            @click="patchConfig({ intensity: level })"
          >
            {{ level === 'subtle' ? 'Subtle' : level === 'cinematic' ? 'Cinematic' : 'Bold' }}
          </button>
        </div>
      </div>

      <div class="ss-num-grid">
        <label class="studio-field">
          Duration · s
          <input
            type="number"
            aria-label="Inspector slide duration"
            min="3"
            max="60"
            step="0.5"
            :value="Math.round((config.durationMs / 1000) * 10) / 10"
            :disabled="disabled"
            @change="setDurationSec"
          />
        </label>
        <label class="studio-field">
          Crossfade · s
          <input
            type="number"
            aria-label="Inspector crossfade duration"
            min="0.2"
            max="4"
            step="0.1"
            :value="Math.round((config.transitionMs / 1000) * 10) / 10"
            :disabled="disabled"
            @change="setTransitionSec"
          />
        </label>
      </div>

      <!-- Look & Captions -->
      <div class="ss-seg-block">
        <span class="ss-sub-label">Cinematic scrim</span>
        <div class="ss-seg" role="group" aria-label="Slideshow scrim">
          <button
            v-for="opt in (['none', 'subtle', 'strong'] as SlideshowScrim[])"
            :key="opt"
            type="button"
            :class="{ active: config.scrim === opt }"
            :aria-pressed="config.scrim === opt"
            :disabled="disabled"
            @click="patchConfig({ scrim: opt })"
          >
            {{ opt === 'none' ? 'Off' : opt === 'subtle' ? 'Subtle' : 'Strong' }}
          </button>
        </div>
      </div>

      <div class="ss-seg-block">
        <span class="ss-sub-label">Square / portrait flyers</span>
        <div class="ss-seg" role="group" aria-label="Flyer fit mode">
          <button
            v-for="opt in (['blur-backdrop', 'cover'] as SlideshowFitMode[])"
            :key="opt"
            type="button"
            :class="{ active: config.fitMode === opt }"
            :aria-pressed="config.fitMode === opt"
            :disabled="disabled"
            @click="patchConfig({ fitMode: opt })"
          >
            {{ opt === 'blur-backdrop' ? 'Blurred backdrop' : 'Fill screen' }}
          </button>
        </div>
      </div>

      <div class="ss-toggles">
        <label class="studio-check">
          <input type="checkbox" :checked="config.showCaptions" :disabled="disabled" @change="patchConfig({ showCaptions: ($event.target as HTMLInputElement).checked })" />
          Show slide captions
        </label>
        <label class="studio-check">
          <input type="checkbox" :checked="config.showProgress" :disabled="disabled" @change="patchConfig({ showProgress: ($event.target as HTMLInputElement).checked })" />
          Subtle progress bar
        </label>
      </div>

      <label v-if="config.showCaptions" class="studio-field">
        Caption position
        <select
          aria-label="Inspector caption position"
          :value="config.captionPosition"
          :disabled="disabled"
          @change="patchConfig({ captionPosition: ($event.target as HTMLSelectElement).value as SlideshowCaptionPosition })"
        >
          <option value="bottom-left">Bottom left (Netflix)</option>
          <option value="bottom-center">Bottom center</option>
          <option value="top-left">Top left</option>
        </select>
      </label>
    </div>
  </details>
</template>

<style scoped>
.ss-panel-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.ss-transport-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.ss-transport-group {
  display: flex;
  gap: 3px;
}
.ss-transport-group .s-icon {
  width: 28px;
  height: 27px;
  border-radius: 6px;
  border: 1px solid var(--border-hair);
}
.ss-transport-group .s-icon.active {
  color: var(--accent);
  border-color: #ddfb7344;
  background: #ddfb7312;
}
.ss-strip {
  display: flex;
  gap: 5px;
  overflow-x: auto;
  padding: 2px 0 4px;
}
.ss-strip-item {
  position: relative;
  width: 44px;
  height: 28px;
  border-radius: 5px;
  overflow: hidden;
  border: 1px solid var(--border-hair);
  flex-shrink: 0;
  background: #0b0d11;
}
.ss-strip-item:hover:not(:disabled) {
  border-color: var(--accent);
}
.ss-strip-item img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  display: block;
}
.ss-strip-item span {
  position: absolute;
  bottom: 1px;
  right: 2px;
  font-size: 8px;
  font-weight: 700;
  color: #fff;
  background: rgba(0, 0, 0, 0.65);
  padding: 0 3px;
  border-radius: 3px;
}
.ss-edit-slides-btn {
  width: 100%;
  justify-content: flex-start;
  gap: 7px;
  min-height: 30px;
  font-size: 11px;
}
.ml-auto { margin-left: auto; opacity: 0.7; }
.ss-sub-label {
  display: block;
  font-size: 10px;
  color: var(--text-muted);
  margin-bottom: 5px;
}
.ss-seg {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: 1fr;
  gap: 3px;
  padding: 2px;
  background: var(--surface-2);
  border: 1px solid var(--border-hair);
  border-radius: 7px;
}
.ss-seg button {
  height: 24px;
  font-size: 10px;
  color: var(--text-muted);
  border-radius: 5px;
  white-space: nowrap;
  padding: 0 4px;
}
.ss-seg button:hover:not(:disabled) { color: var(--text-primary); }
.ss-seg button.active {
  background: #ddfb731a;
  color: var(--accent);
  font-weight: 550;
}
.ss-num-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.ss-num-grid input {
  width: 100%;
  min-width: 0;
  background: var(--surface-2);
  border: 1px solid var(--border-hair);
  border-radius: 6px;
  height: 29px;
  font-size: 11px;
  padding: 4px 8px;
  color: var(--text-primary);
}
.ss-toggles {
  display: flex;
  flex-direction: column;
  gap: 7px;
  padding: 2px 0;
}
.ss-toggles .studio-check {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 11px;
  color: var(--text-muted);
}
.ss-toggles input { accent-color: var(--accent); }
</style>
