<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import EmptyStateIcon from '@/components/empty-state/EmptyStateIcon.vue';
import { Skeleton, LoadingSkeleton, SkeletonIndicator } from '@/components/ui/skeleton';
import SlideshowPoster from './SlideshowPoster.vue';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  FolderOpen,
  GripVertical,
  Image as ImageIcon,
  Images,
  MessageSquareText,
  Monitor,
  Pause,
  Play,
  RefreshCw,
  Search,
  SkipForward,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-vue-next';
import { api, type MediaLibraryFile } from '@/lib/api';
import { shortId } from '@/lib/ids';
import {
  MAX_MEDIA_BYTES,
  mediaAccept,
  mediaAssetUrl,
  mediaExtensions,
  mediaFileLabel,
  mediaFileSize,
  mediaFilesForKind,
  mediaFormatHint,
} from '@/lib/studio/media-library';
import type { SlideshowConfig, SlideshowSlide, StudioSource } from '../../../../shared/production';
import { Notice } from '@/components/ui/notice';

const props = defineProps<{
  config: SlideshowConfig;
  name: string;
  loop: boolean;
  paused: boolean;
  files: MediaLibraryFile[];
  listing: boolean;
  libraryError: string;
  disabled: boolean;
}>();

const emit = defineEmits<{
  'update:config': [value: SlideshowConfig];
  'update:name': [value: string];
  'update:loop': [value: boolean];
  'update:paused': [value: boolean];
  'name-edited': [];
  'refresh-files': [];
  'browse-library': [];
  'files-uploaded': [files: MediaLibraryFile[]];
  'error': [message: string];
}>();

const query = ref('');
const brokenThumbs = ref(new Set<string>());
const uploadInput = ref<HTMLInputElement>();
const uploading = ref(false);
const uploadLabel = ref('');
const uploadProgress = ref(0);
const dragDepth = ref(0);
const selectedSlideId = ref<string | null>(null);
const previewPaused = ref(false);
const previewStep = ref(0);
const previewTargetSlideId = ref<string | undefined>(undefined);
const previewStepDirection = ref<-1 | 1 | undefined>(undefined);
const draggingSlideIndex = ref<number | null>(null);

const imageFiles = computed(() => mediaFilesForKind(props.files, 'image', query.value));
const totalImages = computed(() => mediaFilesForKind(props.files, 'image').length);

const selectedSlide = computed(() =>
  props.config.slides.find(slide => slide.id === selectedSlideId.value) ?? props.config.slides[0] ?? null,
);

watch(() => props.config.slides, slides => {
  if (!slides.length) {
    selectedSlideId.value = null;
  } else if (!selectedSlideId.value || !slides.some(s => s.id === selectedSlideId.value)) {
    selectedSlideId.value = slides[0].id;
  }
}, { immediate: true });

const previewSource = computed<StudioSource>(() => ({
  id: 'slideshow_dialog_preview',
  name: props.name.trim() || 'Image Slideshow',
  kind: 'slideshow',
  slideshow: props.config,
  loop: props.loop,
  playback: {
    paused: previewPaused.value,
    restart: 0,
    ...(previewStep.value ? {
      step: previewStep.value,
      ...(previewTargetSlideId.value ? { targetSlideId: previewTargetSlideId.value } : { stepDirection: previewStepDirection.value ?? 1 }),
    } : {}),
  },
  audio: { volume: 0, muted: true, mode: 'follow', delayMs: 0 },
}));

function patchConfig(patch: Partial<SlideshowConfig>) {
  emit('update:config', { ...props.config, ...patch });
}

function slidePositions(path: string): number[] {
  const result: number[] = [];
  props.config.slides.forEach((slide, idx) => {
    if (slide.url === path) result.push(idx + 1);
  });
  return result;
}

function toggleFile(file: MediaLibraryFile) {
  if (props.disabled) return;
  const existingIdx = props.config.slides.findIndex(slide => slide.url === file.path);
  if (existingIdx >= 0) {
    const next = props.config.slides.filter((_, idx) => idx !== existingIdx);
    patchConfig({ slides: next });
    return;
  }
  addSlidesFromUrls([file.path]);
}

function addSlidesFromUrls(urls: string[]) {
  if (!urls.length) return;
  const room = Math.max(0, 60 - props.config.slides.length);
  if (!room) {
    emit('error', 'A slideshow can include up to 60 images.');
    return;
  }
  const additions: SlideshowSlide[] = urls.slice(0, room).map(url => ({
    id: shortId('slide'),
    url,
  }));
  const next = [...props.config.slides, ...additions];
  patchConfig({ slides: next });
  if (!props.name.trim()) {
    emit('update:name', 'Pre-Service Slideshow');
  }
  if (additions.length) {
    selectSlide(additions[additions.length - 1].id);
  }
}

function selectSlide(slideId: string) {
  selectedSlideId.value = slideId;
  previewTargetSlideId.value = slideId;
  previewStepDirection.value = undefined;
  previewStep.value++;
}

function previewNext() {
  if (props.config.slides.length < 2) return;
  previewTargetSlideId.value = undefined;
  previewStepDirection.value = 1;
  previewStep.value++;
}

function moveSlide(index: number, delta: -1 | 1) {
  const target = index + delta;
  if (target < 0 || target >= props.config.slides.length) return;
  const next = [...props.config.slides];
  const [moved] = next.splice(index, 1);
  next.splice(target, 0, moved);
  patchConfig({ slides: next });
}

function removeSlide(slideId: string) {
  patchConfig({ slides: props.config.slides.filter(s => s.id !== slideId) });
}

function updateCaption(slideId: string, field: 'eyebrow' | 'title' | 'subtitle', value: string) {
  const next = props.config.slides.map(slide => {
    if (slide.id !== slideId) return slide;
    const copy = { ...slide };
    if (value) copy[field] = value;
    else delete copy[field];
    return copy;
  });
  patchConfig({ slides: next });
}

function slideHasCaption(slide: SlideshowSlide): boolean {
  return !!(slide.eyebrow?.trim() || slide.title?.trim() || slide.subtitle?.trim());
}

function slideLabel(slide: SlideshowSlide): string {
  const match = props.files.find(f => f.path === slide.url);
  if (match) return mediaFileLabel(match);
  return decodeURIComponent(slide.url.split('/').pop() || 'Image');
}

function thumbUrl(file: MediaLibraryFile): string | undefined {
  if (brokenThumbs.value.has(file.path)) return undefined;
  return mediaAssetUrl(file.thumbnail || file.path);
}

function markThumbBroken(path: string) {
  brokenThumbs.value = new Set([...brokenThumbs.value, path]);
}

function onSlideDragStart(index: number, event: DragEvent) {
  draggingSlideIndex.value = index;
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(index));
  }
}

function onSlideDrop(targetIndex: number) {
  const from = draggingSlideIndex.value;
  draggingSlideIndex.value = null;
  if (from === null || from === targetIndex) return;
  const next = [...props.config.slides];
  const [moved] = next.splice(from, 1);
  next.splice(targetIndex, 0, moved);
  patchConfig({ slides: next });
}

async function uploadFiles(incoming: File[]) {
  if (!incoming.length || props.disabled || uploading.value) return;
  const valid: File[] = [];
  for (const file of incoming) {
    if (!mediaExtensions.image.test(file.name)) {
      emit('error', `Skipped “${file.name}”: choose ${mediaFormatHint.image}.`);
      continue;
    }
    if (!file.size || file.size > MAX_MEDIA_BYTES) {
      emit('error', `Skipped “${file.name}”: file must be between 1 B and 512 MB.`);
      continue;
    }
    valid.push(file);
  }
  if (!valid.length) return;
  uploading.value = true;
  uploadProgress.value = 0;
  emit('error', '');
  const uploadedFiles: MediaLibraryFile[] = [];
  try {
    for (let i = 0; i < valid.length; i++) {
      const file = valid[i];
      uploadLabel.value = valid.length > 1 ? `Uploading ${i + 1} of ${valid.length}…` : 'Uploading…';
      const result = await api.uploadMedia('backgrounds', file, {
        onProgress: pct => {
          uploadProgress.value = Math.round(((i + pct / 100) / valid.length) * 100);
        },
      });
      uploadedFiles.push({
        name: result.path.split('/').pop() ?? file.name,
        path: result.path,
        thumbnail: result.thumbnail,
        bytes: file.size,
        modifiedAt: new Date().toISOString(),
      });
    }
    if (uploadedFiles.length) {
      emit('files-uploaded', uploadedFiles);
      addSlidesFromUrls(uploadedFiles.map(f => f.path));
    }
  } catch (cause) {
    emit('error', (cause as Error).message || 'Images could not be uploaded. Try again.');
  } finally {
    uploading.value = false;
    uploadLabel.value = '';
    uploadProgress.value = 0;
  }
}

function onFileChange(event: Event) {
  const input = event.target as HTMLInputElement;
  const list = Array.from(input.files ?? []);
  input.value = '';
  if (list.length) void uploadFiles(list);
}

function hasFiles(event: DragEvent) {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}
function onDragEnter(event: DragEvent) {
  if (hasFiles(event) && !props.disabled) { event.preventDefault(); dragDepth.value++; }
}
function onDragLeave(event: DragEvent) {
  if (hasFiles(event)) { event.preventDefault(); dragDepth.value = Math.max(0, dragDepth.value - 1); }
}
function onDragOver(event: DragEvent) {
  if (hasFiles(event)) { event.preventDefault(); if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'; }
}
function onDrop(event: DragEvent) {
  if (!hasFiles(event)) return;
  event.preventDefault();
  dragDepth.value = 0;
  const dropped = Array.from(event.dataTransfer?.files ?? []);
  if (dropped.length) void uploadFiles(dropped);
}

function durationSec(): number {
  return Math.round((props.config.durationMs / 1000) * 10) / 10;
}
function transitionSec(): number {
  return Math.round((props.config.transitionMs / 1000) * 10) / 10;
}
function setDurationSec(event: Event) {
  const raw = Number((event.target as HTMLInputElement).value);
  if (!Number.isFinite(raw)) return;
  const ms = Math.round(Math.max(3, Math.min(60, raw)) * 1000);
  patchConfig({ durationMs: ms });
}
function setTransitionSec(event: Event) {
  const raw = Number((event.target as HTMLInputElement).value);
  if (!Number.isFinite(raw)) return;
  const ms = Math.round(Math.max(0.2, Math.min(4, raw)) * 1000);
  patchConfig({ transitionMs: ms });
}

defineExpose({ addSlidesFromUrls });
</script>

<template>
  <section
    class="slideshow-workspace"
    data-testid="slideshow-source-editor"
    @dragenter="onDragEnter"
    @dragleave="onDragLeave"
    @dragover="onDragOver"
    @drop="onDrop"
  >
    <!-- Left: Multi-select Media Library -->
    <div class="ss-library">
      <div class="ss-library-head">
        <h3>Choose photos</h3>
        <span class="ss-count">{{ query.trim() ? `${imageFiles.length} of ${totalImages}` : totalImages }}</span>
        <span class="ss-hint">Click to add or remove</span>
        <button type="button" class="ss-icon-btn" aria-label="Refresh media library" :disabled="listing" @click="emit('refresh-files')">
          <SkeletonIndicator v-if="listing" />
          <RefreshCw v-else :size="13" />
        </button>
      </div>

      <div class="ss-tools">
        <label data-field-group class="ss-search">
          <Search :size="14" />
          <input v-model="query" type="search" aria-label="Search slideshow images" placeholder="Search images…" @keydown.enter.prevent />
          <button v-if="query" type="button" aria-label="Clear search" @click="query = ''"><X :size="12" /></button>
        </label>
        <button type="button" class="ss-tool-btn" :disabled="disabled || uploading" @click="emit('browse-library')">
          <FolderOpen :size="13" />
          <span>Browse</span>
        </button>
        <button type="button" class="ss-tool-btn primary" :disabled="disabled || uploading" @click="uploadInput?.click()">
          <Upload :size="13" />
          <span>Upload</span>
        </button>
        <input
          ref="uploadInput"
          class="ss-file-input"
          type="file"
          multiple
          :accept="mediaAccept.image"
          data-testid="slideshow-media-upload"
          aria-label="Upload slideshow images"
          tabindex="-1"
          :disabled="disabled"
          @change="onFileChange"
        />
      </div>

      <div v-if="uploading" class="ss-upload-bar" role="status">
        <span>{{ uploadLabel }} {{ uploadProgress }}%</span>
        <progress :value="uploadProgress" max="100" />
      </div>

      <Notice v-if="libraryError" class="ss-lib-error" :message="libraryError"><template #actions><button type="button" @click="emit('refresh-files')">Try again</button></template></Notice>

      <LoadingSkeleton v-if="listing && !files.length" class="ss-grid-loading" label="Loading images">
        <div v-for="n in 6" :key="n" class="ss-skeleton-card" aria-hidden="true">
          <Skeleton class="ss-skeleton-thumb" height="auto" :radius="6" />
          <Skeleton width="72%" :height="9" />
        </div>
      </LoadingSkeleton>

      <div v-else-if="imageFiles.length" class="ss-media-grid" data-testid="slideshow-media-grid">
        <button
          v-for="file in imageFiles"
          :key="file.path"
          type="button"
          class="ss-asset"
          :class="{ selected: slidePositions(file.path).length > 0 }"
          :aria-pressed="slidePositions(file.path).length > 0"
          :aria-label="'Toggle ' + mediaFileLabel(file)"
          :disabled="disabled"
          @click="toggleFile(file)"
        >
          <span class="ss-asset-thumb">
            <img v-if="thumbUrl(file)" :src="thumbUrl(file)" alt="" loading="lazy" decoding="async" @error="markThumbBroken(file.path)" />
            <ImageIcon v-else :size="22" />
            <span v-if="slidePositions(file.path).length" class="ss-order-badge">
              {{ slidePositions(file.path)[0] }}
            </span>
          </span>
          <span class="ss-asset-label">
            <b :title="mediaFileLabel(file)">{{ mediaFileLabel(file) }}</b>
            <small v-if="file.bytes !== undefined">{{ mediaFileSize(file.bytes) }}</small>
          </span>
        </button>
      </div>

      <div v-else-if="!libraryError" class="ss-empty">
        <EmptyStateIcon :subject="query ? 'search' : 'media'" />
        <h4>{{ query ? 'No matching images' : 'Drop photos to start a slideshow' }}</h4>
        <p>{{ query ? 'Try another search term.' : 'Upload multiple images at once or drag them right here.' }}</p>
        <button type="button" class="s-button" @click="query ? query = '' : uploadInput?.click()">
          {{ query ? 'Clear search' : 'Upload images' }}
          <ArrowUpRight :size="12" />
        </button>
      </div>

      <div class="ss-footnote">
        <span>Drop multiple images · PNG, JPG, WebP</span>
        <span>Up to 60 slides</span>
      </div>
    </div>

    <!-- Right: Live Preview + Reel + Captions + Look -->
    <aside class="ss-inspector" aria-label="Slideshow configuration">
      <div class="ss-preview-wrap">
        <div class="ss-preview-stage" data-testid="slideshow-live-preview">
          <SlideshowPoster v-if="config.slides.length" :source="previewSource" :animate="true" />
          <div v-else class="ss-preview-empty">
            <Images :size="24" :stroke-width="1.4" />
            <span>Select 1 or more images on the left</span>
          </div>
        </div>
        <div v-if="config.slides.length" class="ss-preview-bar">
          <span><Monitor :size="11" /> Live motion preview</span>
          <div class="ss-preview-transport">
            <button type="button" class="ss-mini-btn" :title="previewPaused ? 'Play preview' : 'Pause preview'" @click="previewPaused = !previewPaused">
              <Play v-if="previewPaused" :size="11" />
              <Pause v-else :size="11" />
            </button>
            <button type="button" class="ss-mini-btn" :disabled="config.slides.length < 2" title="Next slide" @click="previewNext">
              <SkipForward :size="11" />
            </button>
          </div>
        </div>
      </div>

      <div class="ss-inspector-scroll">
      <label class="studio-field ss-name-field">
        Name
        <input
          :value="name"
          placeholder="e.g. Pre-Service Slideshow"
          maxlength="100"
          required
          :disabled="disabled"
          @input="emit('update:name', ($event.target as HTMLInputElement).value); emit('name-edited')"
        />
      </label>

      <!-- Selected Slide Reel -->
      <div class="ss-section">
        <div class="ss-section-head">
          <span>Slide reel</span>
          <span class="ss-count">{{ config.slides.length }}</span>
        </div>

        <div v-if="config.slides.length" class="ss-reel" data-testid="slideshow-reel">
          <div
            v-for="(slide, idx) in config.slides"
            :key="slide.id"
            class="ss-slide-row"
            :class="{ active: selectedSlide?.id === slide.id }"
            draggable="true"
            @dragstart="onSlideDragStart(idx, $event)"
            @dragover.prevent
            @drop.prevent="onSlideDrop(idx)"
            @dragend="draggingSlideIndex = null"
            @click="selectSlide(slide.id)"
          >
            <GripVertical :size="12" class="ss-grip" aria-hidden="true" />
            <span class="ss-slide-idx">{{ idx + 1 }}</span>
            <img class="ss-slide-thumb" :src="mediaAssetUrl(slide.url)" alt="" />
            <div class="ss-slide-meta">
              <b :title="slide.title || slideLabel(slide)">{{ slide.title?.trim() || slideLabel(slide) }}</b>
              <small v-if="slideHasCaption(slide)" class="has-cap"><MessageSquareText :size="10" /> Caption set</small>
              <small v-else>Pure photo</small>
            </div>
            <div class="ss-slide-actions" @click.stop>
              <button type="button" class="ss-mini-btn" :disabled="disabled || idx === 0" aria-label="Move slide up" @click="moveSlide(idx, -1)"><ArrowUp :size="11" /></button>
              <button type="button" class="ss-mini-btn" :disabled="disabled || idx === config.slides.length - 1" aria-label="Move slide down" @click="moveSlide(idx, 1)"><ArrowDown :size="11" /></button>
              <button type="button" class="ss-mini-btn danger" :disabled="disabled" aria-label="Remove slide" @click="removeSlide(slide.id)"><Trash2 :size="11" /></button>
            </div>
          </div>
        </div>
        <p v-else class="ss-reel-empty">No photos added yet. Click photos on the left to build your reel.</p>

        <!-- Optional Netflix Caption editor for the active slide -->
        <div v-if="selectedSlide" class="ss-caption-card" data-testid="slideshow-caption-editor">
          <div class="ss-caption-head">
            <span>Slide {{ config.slides.findIndex(s => s.id === selectedSlide!.id) + 1 }} caption</span>
            <small>Optional · blank = photo only</small>
          </div>
          <input
            :value="selectedSlide.eyebrow ?? ''"
            type="text"
            maxlength="60"
            placeholder="Tag / eyebrow (e.g. UPCOMING)"
            aria-label="Slide caption eyebrow"
            :disabled="disabled"
            @input="updateCaption(selectedSlide.id, 'eyebrow', ($event.target as HTMLInputElement).value)"
          />
          <input
            :value="selectedSlide.title ?? ''"
            type="text"
            maxlength="120"
            placeholder="Title (e.g. Youth Night · This Friday)"
            aria-label="Slide caption title"
            :disabled="disabled"
            @input="updateCaption(selectedSlide.id, 'title', ($event.target as HTMLInputElement).value)"
          />
          <input
            :value="selectedSlide.subtitle ?? ''"
            type="text"
            maxlength="220"
            placeholder="Subtitle (e.g. Doors open 6:30 PM)"
            aria-label="Slide caption subtitle"
            :disabled="disabled"
            @input="updateCaption(selectedSlide.id, 'subtitle', ($event.target as HTMLInputElement).value)"
          />
        </div>
      </div>

      <!-- Motion, Pacing & Netflix Look -->
      <div class="ss-section">
        <div class="ss-section-head">
          <span><Sparkles :size="11" /> Motion & look</span>
        </div>

        <div class="ss-controls-grid">
          <label class="studio-field">
            Motion
            <select
              aria-label="Slideshow motion"
              :value="config.motion"
              :disabled="disabled"
              @change="patchConfig({ motion: ($event.target as HTMLSelectElement).value as SlideshowConfig['motion'] })"
            >
              <option value="apple-grow">Apple Grow (Alternating)</option>
              <option value="grow">Slow Grow (Center)</option>
              <option value="pull-out">Slow Pull-Out</option>
              <option value="drift">Gentle Drift</option>
              <option value="none">Crossfade Only</option>
            </select>
          </label>
          <label class="studio-field">
            Intensity
            <select
              aria-label="Motion intensity"
              :value="config.intensity"
              :disabled="disabled || config.motion === 'none'"
              @change="patchConfig({ intensity: ($event.target as HTMLSelectElement).value as SlideshowConfig['intensity'] })"
            >
              <option value="subtle">Subtle</option>
              <option value="cinematic">Cinematic</option>
              <option value="bold">Bold</option>
            </select>
          </label>
          <label class="studio-field">
            Slide (sec)
            <input
              type="number"
              aria-label="Slide duration seconds"
              min="3"
              max="60"
              step="0.5"
              :value="durationSec()"
              :disabled="disabled"
              @change="setDurationSec"
            />
          </label>
          <label class="studio-field">
            Crossfade (sec)
            <input
              type="number"
              aria-label="Crossfade duration seconds"
              min="0.2"
              max="4"
              step="0.1"
              :value="transitionSec()"
              :disabled="disabled"
              @change="setTransitionSec"
            />
          </label>
          <label class="studio-field">
            Scrim vignette
            <select
              aria-label="Slideshow scrim"
              :value="config.scrim"
              :disabled="disabled"
              @change="patchConfig({ scrim: ($event.target as HTMLSelectElement).value as SlideshowConfig['scrim'] })"
            >
              <option value="none">None</option>
              <option value="subtle">Subtle (Netflix)</option>
              <option value="strong">Strong</option>
            </select>
          </label>
          <label class="studio-field">
            Flyer fit
            <select
              aria-label="Square and portrait flyer fit"
              :value="config.fitMode"
              :disabled="disabled"
              @change="patchConfig({ fitMode: ($event.target as HTMLSelectElement).value as SlideshowConfig['fitMode'] })"
            >
              <option value="blur-backdrop">Blurred backdrop</option>
              <option value="cover">Fill screen</option>
            </select>
          </label>
        </div>

        <label v-if="config.showCaptions" class="studio-field ss-full-field">
          Caption position
          <select
            aria-label="Caption position"
            :value="config.captionPosition"
            :disabled="disabled"
            @change="patchConfig({ captionPosition: ($event.target as HTMLSelectElement).value as SlideshowConfig['captionPosition'] })"
          >
            <option value="bottom-left">Bottom left (Netflix)</option>
            <option value="bottom-center">Bottom center</option>
            <option value="top-left">Top left</option>
          </select>
        </label>

        <div class="ss-checks">
          <label class="studio-check"><input type="checkbox" :checked="config.showCaptions" :disabled="disabled" @change="patchConfig({ showCaptions: ($event.target as HTMLInputElement).checked })" />Show captions</label>
          <label class="studio-check"><input type="checkbox" :checked="loop" :disabled="disabled" @change="emit('update:loop', ($event.target as HTMLInputElement).checked)" />Loop</label>
          <label class="studio-check"><input type="checkbox" :checked="config.shuffle" :disabled="disabled" @change="patchConfig({ shuffle: ($event.target as HTMLInputElement).checked })" />Shuffle</label>
          <label class="studio-check"><input type="checkbox" :checked="config.showProgress" :disabled="disabled" @change="patchConfig({ showProgress: ($event.target as HTMLInputElement).checked })" />Progress bar</label>
          <label class="studio-check"><input type="checkbox" :checked="paused" :disabled="disabled" @change="emit('update:paused', ($event.target as HTMLInputElement).checked)" />Start paused</label>
        </div>
      </div>
      </div>
    </aside>

    <div v-if="dragDepth > 0" class="ss-drop-overlay">
      <Upload :size="28" />
      <b>Drop photos to add to slideshow</b>
      <span>PNG, JPG, WebP · Multiple files supported</span>
    </div>
  </section>
</template>

<style scoped>
.slideshow-workspace {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  min-height: 0;
  min-width: 0;
  position: relative;
}
.ss-library {
  display: flex;
  flex-direction: column;
  min-height: 0;
  min-width: 0;
  padding: 18px 16px 0;
}
.ss-library-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  flex-shrink: 0;
}
.ss-library-head h3 {
  font-size: 14px;
  font-weight: 550;
  color: var(--text-primary);
}
.ss-count {
  border: 1px solid var(--border-hair);
  border-radius: 6px;
  padding: 1px 6px;
  font-size: 10px;
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}
.ss-hint {
  font-size: 10px;
  color: var(--text-subtle);
}
.ss-icon-btn {
  margin-left: auto;
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border-radius: 7px;
  color: var(--text-muted);
}
.ss-icon-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.ss-tools {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-bottom: 14px;
  flex-shrink: 0;
}
.ss-search {
  display: flex;
  align-items: center;
  gap: 7px;
  flex: 1;
  min-width: 0;
  height: 34px;
  padding: 0 9px;
  border-radius: 8px;
  border: 1px solid var(--border-hair);
  background: var(--surface-2);
  color: var(--text-subtle);
}
.ss-search:focus-within { border-color: var(--accent); }
.ss-search input {
  flex: 1;
  min-width: 0;
  background: transparent;
  border: 0;
  outline: 0 !important;
  font-size: 11px;
  color: var(--text-primary);
}
.ss-search button { color: var(--text-muted); display: grid; place-items: center; }
.ss-tool-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 10px;
  border-radius: 8px;
  font-size: 11px;
  font-weight: 500;
  border: 1px solid var(--border-hair);
  color: var(--text-muted);
  background: transparent;
  white-space: nowrap;
}
.ss-tool-btn.primary {
  background: var(--surface-3);
  border-color: var(--border-glow);
  color: var(--text-primary);
}
.ss-tool-btn:hover:not(:disabled) { background: var(--bg-hover); color: var(--text-primary); }
.ss-file-input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}
.ss-upload-bar {
  margin-bottom: 10px;
  font-size: 10px;
  color: var(--accent);
}
.ss-upload-bar progress {
  display: block;
  width: 100%;
  height: 3px;
  margin-top: 5px;
  accent-color: var(--accent);
}
.ss-lib-error { font-size: 11px; color: #efb6aa; margin-bottom: 10px; }
.ss-lib-error button { color: var(--accent); margin-left: 8px; }
.ss-grid-loading {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 10px;
}
.ss-skeleton-card { display: flex; flex-direction: column; gap: 6px; }
.ss-skeleton-thumb { aspect-ratio: 16 / 10; }
.ss-media-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(112px, 1fr));
  grid-auto-rows: max-content;
  gap: 10px;
  overflow-y: auto;
  min-height: 0;
  flex: 1;
  padding: 2px 2px 14px;
}
.ss-asset {
  text-align: left;
  overflow: hidden;
  border-radius: 9px;
  border: 1px solid var(--border-hair);
  background: var(--surface-2);
  min-width: 0;
}
.ss-asset:hover { border-color: var(--border-glow); background: var(--surface-3); }
.ss-asset.selected {
  border-color: var(--accent);
  background: #ddfb730c;
  box-shadow: 0 0 0 1px #ddfb7330;
}
.ss-asset-thumb {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  aspect-ratio: 16 / 10;
  background: #141619;
  overflow: hidden;
  border-bottom: 1px solid var(--border-hair);
  color: var(--text-subtle);
}
.ss-asset-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.ss-order-badge {
  position: absolute;
  top: 6px;
  right: 6px;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  border-radius: 999px;
  background: var(--accent);
  color: #102632;
  font-size: 10px;
  font-weight: 700;
  display: grid;
  place-items: center;
  box-shadow: 0 1px 6px rgba(0, 0, 0, 0.45);
}
.ss-asset-label {
  display: block;
  padding: 8px;
}
.ss-asset-label b {
  display: block;
  font-size: 10px;
  font-weight: 450;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ss-asset-label small {
  display: block;
  margin-top: 2px;
  font-size: 9px;
  color: var(--text-subtle);
}
.ss-empty {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  gap: 8px;
  padding: 20px;
  color: var(--text-subtle);
}
.ss-empty h4 { font-size: 13px; color: var(--text-primary); font-weight: 500; }
.ss-empty p { font-size: 11px; max-width: 220px; line-height: 1.5; }
.ss-footnote {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 0;
  margin-top: auto;
  border-top: 1px solid var(--border-hair);
  font-size: 9px;
  color: var(--text-subtle);
}

.ss-inspector {
  border-left: 1px solid var(--border-hair);
  background: #10111348;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  display: flex;
  flex-direction: column;
}
.ss-preview-wrap {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 14px 15px 10px;
  border-bottom: 1px solid var(--border-hair);
  background: #10111380;
  flex-shrink: 0;
}
.ss-inspector-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 15px 16px;
  display: flex;
  flex-direction: column;
  gap: 13px;
}
.ss-preview-stage {
  position: relative;
  aspect-ratio: 16 / 9;
  width: 100%;
  border-radius: 8px;
  overflow: hidden;
  border: 1px solid var(--border-hair);
  background: #090b10;
}
.ss-preview-empty {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  color: var(--text-subtle);
  font-size: 11px;
}
.ss-preview-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 10px;
  color: var(--text-subtle);
}
.ss-preview-bar > span { display: inline-flex; align-items: center; gap: 5px; }
.ss-preview-transport { display: flex; gap: 4px; }
.ss-name-field input,
.ss-controls-grid input,
.ss-controls-grid select,
.ss-full-field select,
.ss-caption-card input {
  width: 100%;
  background: var(--surface-2);
  border: 1px solid var(--border-hair);
  border-radius: 6px;
  height: 30px;
  font-size: 11px;
  padding: 5px 8px;
  color: var(--text-primary);
}
.ss-section {
  border-top: 1px solid var(--border-hair);
  padding-top: 12px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}
.ss-section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 11px;
  font-weight: 550;
  color: var(--text-primary);
}
.ss-section-head > span { display: inline-flex; align-items: center; gap: 5px; }
.ss-reel {
  display: flex;
  flex-direction: column;
  gap: 5px;
  max-height: 160px;
  overflow-y: auto;
  padding-right: 2px;
}
.ss-slide-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 6px;
  border-radius: 7px;
  border: 1px solid var(--border-hair);
  background: var(--surface-2);
  cursor: pointer;
}
.ss-slide-row:hover { border-color: var(--border-glow); }
.ss-slide-row.active {
  border-color: var(--accent);
  background: #ddfb730d;
}
.ss-grip { color: var(--text-subtle); cursor: grab; flex-shrink: 0; }
.ss-slide-idx {
  font-size: 9px;
  font-weight: 600;
  color: var(--text-subtle);
  width: 14px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.ss-slide-thumb {
  width: 34px;
  height: 22px;
  border-radius: 4px;
  object-fit: cover;
  background: #0d1014;
  flex-shrink: 0;
}
.ss-slide-meta {
  flex: 1;
  min-width: 0;
}
.ss-slide-meta b {
  display: block;
  font-size: 10px;
  font-weight: 500;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.ss-slide-meta small {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  font-size: 9px;
  color: var(--text-subtle);
}
.ss-slide-meta small.has-cap { color: var(--accent); }
.ss-slide-actions { display: flex; gap: 2px; flex-shrink: 0; }
.ss-mini-btn {
  width: 22px;
  height: 22px;
  display: grid;
  place-items: center;
  border-radius: 5px;
  color: var(--text-muted);
  border: 1px solid transparent;
}
.ss-mini-btn:hover:not(:disabled) { background: var(--bg-hover); color: var(--text-primary); }
.ss-mini-btn.danger:hover:not(:disabled) { color: #efb6aa; }
.ss-mini-btn:disabled { opacity: 0.3; cursor: default; }
.ss-reel-empty { font-size: 10px; color: var(--text-subtle); line-height: 1.5; }

.ss-caption-card {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 9px;
  border-radius: 8px;
  border: 1px solid var(--border-hair);
  background: #0c0d1066;
}
.ss-caption-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
}
.ss-caption-head span { font-size: 10px; font-weight: 550; color: var(--text-primary); }
.ss-caption-head small { font-size: 9px; color: var(--text-subtle); }

.ss-controls-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}
.ss-controls-grid .studio-field,
.ss-full-field {
  font-size: 10px;
  gap: 4px;
  min-width: 0;
}
.ss-checks {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 7px 10px;
  padding-top: 4px;
}
.ss-checks .studio-check {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 10px;
  color: var(--text-muted);
}
.ss-checks input { accent-color: var(--accent); }

.ss-drop-overlay {
  position: absolute;
  inset: 8px;
  background: #17181bf2;
  border: 1px dashed var(--accent);
  border-radius: 8px;
  z-index: 4;
  pointer-events: none;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 10px;
  color: var(--accent);
}
.ss-drop-overlay b { font-size: 15px; color: var(--text-primary); font-weight: 500; }
.ss-drop-overlay span { font-size: 11px; color: var(--text-muted); }

@media (max-width: 900px) {
  .slideshow-workspace { grid-template-columns: minmax(0, 1fr) 280px; }
}
@media (max-width: 700px) {
  .slideshow-workspace { display: flex; flex-direction: column; overflow-y: auto; }
  .ss-library { min-height: 220px; }
  .ss-media-grid { max-height: 220px; }
  .ss-inspector { border-left: 0; border-top: 1px solid var(--border-hair); overflow: visible; }
  .ss-inspector-scroll { overflow: visible; }
}
</style>
