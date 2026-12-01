<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import {
  GripVertical,
  Pencil,
  Copy,
  Trash2,
  Play,
  MoreVertical,
  ArrowUp,
  ArrowDown,
  Eye,
  X,
} from 'lucide-vue-next';
import type { Item } from '@/types';
import { ensureScenePosterMedia, scenePosterMedia } from '@/lib/studio/scene-poster-media';
import { mediaUrl } from '@/lib/api';
import { usePlaybackStore } from '@/stores/playback';
import { useContentStore } from '@/stores/content';
import { useWorkspaceNavigationClose, workspaceDockVisible } from '@/composables/useWorkspaceDock';
import PreviewSurface from './PreviewSurface.vue';
import BottomSheet from '@/components/ui/BottomSheet.vue';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import BackgroundLayer from '@/components/live/BackgroundLayer.vue';
import ContentLayer from '@/components/live/ContentLayer.vue';

const props = withDefaults(
  defineProps<{
    item: Item;
    index: number;
    isCurrent: boolean;
    editable?: boolean;
    playlistId?: string | null;
    view?: 'list' | 'grid';
  }>(),
  { view: 'list', editable: true },
);

const playback = usePlaybackStore();
const content = useContentStore();
const prayerLabel = computed(() => playback.prayerLabelFor(props.item.id)?.display);

const emit = defineEmits<{
  (e: 'edit'): void;
  (e: 'duplicate'): void;
  (e: 'delete'): void;
  (e: 'jump'): void;
}>();

const sheetOpen = ref(false);
const previewOpen = ref(false);
const previewClose = ref<HTMLButtonElement>();
function previewFocus(event: Event) { event.preventDefault(); void nextTick(() => previewClose.value?.focus({ preventScroll: true })); }
useWorkspaceNavigationClose(() => {
  previewOpen.value = false;
  sheetOpen.value = false;
  return true;
});

function openPreview() {
  previewOpen.value = true;
  sheetOpen.value = false;
}

const canMoveUp = computed(() => props.index > 0);
const canMoveDown = computed(
  () => props.index < playback.items.length - 1,
);

async function moveUp() {
  const playlistId = props.playlistId ?? content.activePlaylistId;
  if (!props.editable || !canMoveUp.value || !playlistId) return;
  await content.reorderItems(playlistId, props.index, props.index - 1);
  sheetOpen.value = false;
}

async function moveDown() {
  const playlistId = props.playlistId ?? content.activePlaylistId;
  if (!props.editable || !canMoveDown.value || !playlistId) return;
  await content.reorderItems(playlistId, props.index, props.index + 1);
  sheetOpen.value = false;
}

function actionThenClose(action: 'edit' | 'duplicate' | 'delete' | 'jump') {
  if (action !== 'jump' && !props.editable) return;
  // Discriminate so Vue's typed-emit overloads resolve.
  switch (action) {
    case 'edit':
      emit('edit');
      break;
    case 'duplicate':
      emit('duplicate');
      break;
    case 'delete':
      emit('delete');
      break;
    case 'jump':
      emit('jump');
      break;
  }
  sheetOpen.value = false;
}

const sheetTitle = computed(
  () => prayerLabel.value
    ? `${prayerLabel.value} ${props.item.title || 'Slide'}`
    : props.item.title || props.item.body || `Slide ${props.index + 1}`,
);

watch(() => props.view === 'list' ? props.item.background?.src : undefined,
  path => { const url = mediaUrl(path); if (url) ensureScenePosterMedia([url]); }, { immediate: true });
const bgUrl = computed(() => scenePosterMedia(mediaUrl(props.item.background?.src)?.replace(/^\//, ''), props.item.background?.kind === 'video' ? 'video' : 'image'));
const bgColor = computed(() => props.item.background?.color);
const isSection = computed(() => props.item.type === 'section');

const durationLabel = computed(() => {
  const s = Math.round(props.item.durationMs / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
});

const typeLabel = computed(
  () => props.item.document ? (props.item.document.type === 'pdf' ? 'PDF' : 'PowerPoint') : ({
    scripture: 'Scripture',
    text: 'Text',
    image: 'Media',
    video: 'Media',
    section: 'Section',
    prayer: 'Prayer',
    'prayer-sub': 'Prayer',
    notes: 'Notes',
    lyrics: 'Lyrics',
    announcement: 'Announcement',
  })[props.item.type],
);
</script>

<template>
  <!-- Section divider — same band in both views, spans full width in grid. -->
  <article
    v-if="isSection"
    class="group relative flex items-center gap-3 px-3 py-2 cursor-pointer transition-colors duration-150 ease-out-cubic rounded-md shrink-0"
    :class="[
      isCurrent
        ? 'bg-white/[0.07]'
        : 'hover:bg-white/[0.04]',
      view === 'grid' ? 'col-span-full' : '',
    ]"
  >
    <span class="text-[10px] font-semibold tracking-[0.18em] uppercase text-accent/85 tnum">
      §{{ String(index + 1).padStart(2, '0') }}
    </span>
    <span class="flex-1 text-sm font-semibold tracking-display text-white truncate">
      {{ item.title || 'Section' }}
    </span>
    <div class="hidden md:flex items-center gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
      <button
        class="h-7 w-7 rounded-lg bg-black/30 border border-hair text-white/80 hover:text-white hover:bg-black/50 flex items-center justify-center transition-colors"
        title="Edit"
        :disabled="!editable"
        @click.stop="emit('edit')"
      >
        <Pencil :size="12" />
      </button>
      <button
        class="h-7 w-7 rounded-lg bg-black/30 border border-hair text-white/80 hover:text-red-300 hover:bg-red-500/20 flex items-center justify-center transition-colors"
        title="Delete"
        :disabled="!editable"
        @click.stop="emit('delete')"
      >
        <Trash2 :size="12" />
      </button>
      <div
        v-if="editable"
        class="drag-handle h-7 w-5 ml-1 cursor-grab active:cursor-grabbing text-white/50 hover:text-white flex items-center justify-center"
        title="Drag to reorder"
      >
        <GripVertical :size="14" />
      </div>
    </div>

    <button
      class="md:hidden h-8 w-8 rounded-lg text-white/65 hover:text-white hover:bg-white/[0.06] flex items-center justify-center transition-colors"
      title="More actions"
      @click.stop="sheetOpen = true"
    >
      <MoreVertical :size="16" />
    </button>
  </article>

  <!-- Grid view — preview-led card. -->
  <article
    v-else-if="view === 'grid'"
    class="group relative panel-soft presentation-slide-card presentation-grid-card overflow-hidden cursor-pointer flex flex-col shrink-0"
    :class="{ 'is-current': isCurrent, 'is-next': item.id === playback.next?.id }"
    tabindex="0"
    :aria-label="`Slide ${index + 1}: ${item.title || item.body || 'Untitled slide'}${isCurrent ? ', current slide' : ''}`"
    :aria-current="isCurrent ? 'true' : undefined"
    @keydown.enter.self.prevent.stop="emit('jump')"
    @dblclick="emit('jump')"
  >
    <div class="relative">
      <PreviewSurface :item="item" :prayer-label="prayerLabel" thumbnail />

      <div class="absolute top-2 left-2 flex items-center gap-1.5">
        <span class="text-[10px] font-semibold tracking-[0.1em] uppercase text-white/85 bg-black/55 backdrop-blur-md rounded-md px-1.5 py-0.5">
          {{ String(index + 1).padStart(2, '0') }}
        </span>
        <span
          v-if="prayerLabel"
          class="text-[10px] font-semibold tracking-[0.1em] uppercase text-accent bg-accent/15 border border-accent/40 backdrop-blur-md rounded-md px-1.5 py-0.5"
        >
          {{ prayerLabel }}
        </span>
      </div>

      <button
        class="md:hidden absolute right-2 top-2 h-8 w-8 rounded-lg bg-black/55 backdrop-blur-md border border-hair text-white/85 hover:text-white hover:bg-black/75 flex items-center justify-center transition-colors"
        title="More actions"
        @click.stop="sheetOpen = true"
      >
        <MoreVertical :size="16" />
      </button>

      <div
        class="hidden md:flex absolute right-2 top-2 items-center gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150"
      >
        <button
          class="h-7 w-7 rounded-lg bg-black/55 backdrop-blur-md border border-hair text-white/85 hover:text-white hover:bg-black/75 flex items-center justify-center transition-colors"
          title="Jump to this slide"
          @click.stop="emit('jump')"
        >
          <Play :size="12" />
        </button>
        <button
          class="h-7 w-7 rounded-lg bg-black/55 backdrop-blur-md border border-hair text-white/85 hover:text-white hover:bg-black/75 flex items-center justify-center transition-colors"
          title="Edit"
          :disabled="!editable"
          @click.stop="emit('edit')"
        >
          <Pencil :size="12" />
        </button>
        <button
          class="h-7 w-7 rounded-lg bg-black/55 backdrop-blur-md border border-hair text-white/85 hover:text-white hover:bg-black/75 flex items-center justify-center transition-colors"
          title="Duplicate"
          :disabled="!editable"
          @click.stop="emit('duplicate')"
        >
          <Copy :size="12" />
        </button>
        <button
          class="h-7 w-7 rounded-lg bg-black/55 backdrop-blur-md border border-hair text-white/85 hover:text-red-300 hover:bg-red-500/20 flex items-center justify-center transition-colors"
          title="Delete"
          :disabled="!editable"
          @click.stop="emit('delete')"
        >
          <Trash2 :size="12" />
        </button>
        <div
          v-if="editable"
          class="drag-handle h-7 w-5 ml-1 cursor-grab active:cursor-grabbing text-white/60 hover:text-white flex items-center justify-center"
          title="Drag to reorder"
        >
          <GripVertical :size="14" />
        </div>
      </div>
    </div>

    <div class="px-3 py-2.5 flex flex-col gap-0.5 min-w-0 border-t border-hair">
      <div class="flex items-center justify-between gap-2">
        <span class="text-[9px] font-medium text-white/50 truncate">
          {{ typeLabel }}
        </span>
        <span v-if="isCurrent" class="slide-current-label">Current</span>
        <span v-else-if="item.id === playback.next?.id" class="slide-next-label">Next</span>
        <span class="text-[11px] text-white/45 tnum shrink-0">{{ durationLabel }}</span>
      </div>
      <div class="text-[12px] font-medium text-white truncate">
        {{ item.title || item.body || 'Untitled slide' }}
      </div>
      <div v-if="item.reference" class="text-xs text-white/50 truncate">
        {{ item.reference }}
      </div>
    </div>
  </article>

  <!-- List view — the original row layout. -->
  <article
    v-else
    class="group relative panel-soft presentation-slide-card presentation-list-card overflow-hidden cursor-pointer shrink-0"
    :class="{ 'is-current': isCurrent, 'is-next': item.id === playback.next?.id }"
    tabindex="0"
    :aria-label="`Slide ${index + 1}: ${item.title || item.body || 'Untitled slide'}${isCurrent ? ', current slide' : ''}`"
    :aria-current="isCurrent ? 'true' : undefined"
    @keydown.enter.self.prevent.stop="emit('jump')"
    @dblclick="emit('jump')"
  >
    <div class="slide-list-row">
      <!-- thumbnail -->
      <div class="relative slide-list-thumbnail shrink-0 overflow-hidden bg-black">
        <img
          v-if="bgUrl"
          :src="bgUrl"
          loading="lazy"
          decoding="async"
          class="absolute inset-0 h-full w-full object-cover"
        />
        <div
          v-else-if="bgColor"
          class="absolute inset-0"
          :style="{ background: bgColor }"
        />
        <div v-else class="absolute inset-0 bg-gradient-to-br from-zinc-800 to-zinc-900" />
        <div class="absolute inset-0 bg-black/30" />
        <div class="absolute top-2 left-2 text-[10px] font-semibold tracking-[0.1em] uppercase text-white/85 bg-black/40 backdrop-blur-sm rounded-md px-1.5 py-0.5">
          {{ String(index + 1).padStart(2, '0') }}
        </div>
      </div>

      <!-- body -->
      <div class="slide-row-body flex-1 min-w-0 flex flex-col justify-center">
        <div class="flex items-center gap-2 mb-1">
          <span class="text-[9px] font-medium text-white/50">
            {{ typeLabel }}
          </span>
          <span
            v-if="prayerLabel"
            class="text-[10px] font-semibold tnum text-accent bg-accent/15 border border-accent/40 rounded-md px-1.5 py-0.5"
          >
            {{ prayerLabel }}
          </span>
          <span class="text-[11px] text-white/40 tnum">{{ durationLabel }}</span>
          <span v-if="isCurrent" class="slide-current-label">Current</span>
          <span v-else-if="item.id === playback.next?.id" class="slide-next-label">Next</span>
        </div>
        <div class="text-[12px] font-medium text-white truncate">
          {{ item.title || item.body || 'Untitled slide' }}
        </div>
        <div v-if="item.reference" class="text-xs text-white/50 truncate mt-0.5">
          {{ item.reference }}
        </div>
      </div>

      <!-- mobile kebab — always visible on small screens -->
      <button
        class="md:hidden absolute right-2 top-2 h-8 w-8 rounded-lg text-white/80 hover:text-white hover:bg-white/[0.06] flex items-center justify-center transition-colors"
        title="More actions"
        @click.stop="sheetOpen = true"
      >
        <MoreVertical :size="16" />
      </button>

      <!-- desktop hover actions -->
      <div
        class="hidden md:flex absolute right-2 top-1/2 -translate-y-1/2 items-center gap-1 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150"
      >
        <button
          class="h-7 w-7 rounded-lg bg-black/40 backdrop-blur-md border border-hair text-white/80 hover:text-white hover:bg-black/60 flex items-center justify-center transition-colors"
          title="Jump to this slide"
          @click.stop="emit('jump')"
        >
          <Play :size="12" />
        </button>
        <button
          class="h-7 w-7 rounded-lg bg-black/40 backdrop-blur-md border border-hair text-white/80 hover:text-white hover:bg-black/60 flex items-center justify-center transition-colors"
          title="Edit"
          :disabled="!editable"
          @click.stop="emit('edit')"
        >
          <Pencil :size="12" />
        </button>
        <button
          class="h-7 w-7 rounded-lg bg-black/40 backdrop-blur-md border border-hair text-white/80 hover:text-white hover:bg-black/60 flex items-center justify-center transition-colors"
          title="Duplicate"
          :disabled="!editable"
          @click.stop="emit('duplicate')"
        >
          <Copy :size="12" />
        </button>
        <button
          class="h-7 w-7 rounded-lg bg-black/40 backdrop-blur-md border border-hair text-white/80 hover:text-red-300 hover:bg-red-500/20 flex items-center justify-center transition-colors"
          title="Delete"
          :disabled="!editable"
          @click.stop="emit('delete')"
        >
          <Trash2 :size="12" />
        </button>
        <div
          v-if="editable"
          class="drag-handle h-7 w-5 ml-1 cursor-grab active:cursor-grabbing text-white/50 hover:text-white flex items-center justify-center"
          title="Drag to reorder"
        >
          <GripVertical :size="14" />
        </div>
      </div>
    </div>
  </article>

  <!-- Mobile bottom sheet — opens from any of the kebab buttons. Lives outside
       the article so it's not transformed/translated by drag-reorder. -->
  <BottomSheet v-model:open="sheetOpen" :title="sheetTitle">
    <div class="grid gap-1.5">
      <button
        v-if="!isSection"
        class="flex items-center gap-3 px-3 h-11 rounded-xl text-sm text-white hover:bg-white/[0.06] active:bg-white/[0.10] transition-colors"
        @click="actionThenClose('jump')"
      >
        <Play :size="16" class="text-accent" />
        Jump to this slide
      </button>
      <button
        v-if="!isSection"
        class="flex items-center gap-3 px-3 h-11 rounded-xl text-sm text-white hover:bg-white/[0.06] active:bg-white/[0.10] transition-colors"
        @click="openPreview"
      >
        <Eye :size="16" class="text-white/70" />
        Preview
      </button>
      <button
        class="flex items-center gap-3 px-3 h-11 rounded-xl text-sm text-white hover:bg-white/[0.06] active:bg-white/[0.10] transition-colors"
        @click="actionThenClose('edit')"
        :disabled="!editable"
      >
        <Pencil :size="16" class="text-white/70" />
        Edit
      </button>
      <button
        v-if="!isSection"
        class="flex items-center gap-3 px-3 h-11 rounded-xl text-sm text-white hover:bg-white/[0.06] active:bg-white/[0.10] transition-colors"
        @click="actionThenClose('duplicate')"
        :disabled="!editable"
      >
        <Copy :size="16" class="text-white/70" />
        Duplicate
      </button>
      <button
        class="flex items-center gap-3 px-3 h-11 rounded-xl text-sm text-white hover:bg-white/[0.06] active:bg-white/[0.10] transition-colors disabled:opacity-40 disabled:pointer-events-none"
        :disabled="!canMoveUp || !editable"
        @click="moveUp"
      >
        <ArrowUp :size="16" class="text-white/70" />
        Move up
      </button>
      <button
        class="flex items-center gap-3 px-3 h-11 rounded-xl text-sm text-white hover:bg-white/[0.06] active:bg-white/[0.10] transition-colors disabled:opacity-40 disabled:pointer-events-none"
        :disabled="!canMoveDown || !editable"
        @click="moveDown"
      >
        <ArrowDown :size="16" class="text-white/70" />
        Move down
      </button>
      <button
        class="flex items-center gap-3 px-3 h-11 rounded-xl text-sm text-red-300 hover:bg-red-500/15 active:bg-red-500/25 transition-colors"
        @click="actionThenClose('delete')"
        :disabled="!editable"
      >
        <Trash2 :size="16" />
        Delete
      </button>
    </div>
  </BottomSheet>

  <!-- Fullscreen slide preview — opened from the mobile bottom sheet's
       Preview action. Renders the slide layers at viewport size so the
       operator can confirm exactly what the projector will show. -->
  <Dialog v-model:open="previewOpen">
    <DialogContent class="slide-mobile-preview-dialog" position="fullscreen" :show-close-button="false"
      @open-auto-focus="previewFocus" @click="previewOpen = false">
      <DialogTitle class="sr-only">Preview: {{ sheetTitle }}</DialogTitle>
      <DialogDescription class="sr-only">Review this slide without changing the live output. Close to return to its actions.</DialogDescription>
      <div class="slide-mobile-preview-stage absolute inset-0" :class="{ 'slide-mobile-preview-with-dock': workspaceDockVisible }">
        <BackgroundLayer :background="item.background" />
        <ContentLayer :item="item" :prayer-label="prayerLabel" />
      </div>
      <button ref="previewClose" type="button"
        class="absolute top-3 right-3 h-10 w-10 rounded-full bg-black/55 backdrop-blur-md border border-hair text-white/85 hover:text-white hover:bg-black/75 flex items-center justify-center transition-colors"
        title="Close preview" aria-label="Close preview" @click.stop="previewOpen = false">
        <X :size="18" />
      </button>
      <div class="absolute top-3 left-3 panel px-2.5 py-1.5 text-[11px] font-semibold tracking-[0.16em] uppercase text-white/65" aria-hidden="true">Preview</div>
    </DialogContent>
  </Dialog>
</template>

<style scoped>
:global([data-slot="dialog-content"].workspace-dialog-panel.slide-mobile-preview-dialog) { inset: 0; transform: none; translate: none; width: 100vw; max-width: none; height: 100dvh; max-height: none; padding: 0; gap: 0; border: 0; border-radius: 0; background: #000; overflow: hidden; }
.slide-mobile-preview-with-dock { bottom: calc(108px + env(safe-area-inset-bottom, 0px)); }
@media (max-width: 767px) { .slide-mobile-preview-with-dock { bottom: calc(86px + env(safe-area-inset-bottom, 0px)); } }
.presentation-slide-card { border-radius: var(--radius-control, 7px); background: var(--surface-2, #1d1f22); transition: background .12s, border-color .12s; }
.presentation-slide-card:hover { border-color: #ffffff26; background: #222429; }
.presentation-slide-card.is-current { border-color: #ddfb7366; background: #ddfb7308; box-shadow: none; }
.presentation-slide-card:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.presentation-slide-card button:disabled { opacity: .3; cursor: not-allowed; }
.presentation-grid-card :deep(.group) { border-radius: 0; border-width: 0; }
.slide-current-label, .slide-next-label { font-size: 8px; font-weight: 500; padding: 2px 4px; border-radius: 3px; white-space: nowrap; }
.slide-current-label { color: var(--accent); background: #ddfb7314; }
.slide-next-label { color: var(--text-muted); background: #ffffff07; }
.slide-list-row { display: flex; height: 80px; }
.slide-list-thumbnail { width: 116px; border-right: 1px solid var(--border-hair); }
.slide-row-body { padding: 10px 148px 10px 12px; }
@media (max-width: 1100px) and (min-width: 768px) { .slide-row-body { padding-right: 35px; } .presentation-list-card>div>div:last-child:not(.slide-row-body) { background: var(--surface-2, #1d1f22); padding: 4px; border-radius: 7px; } }
@media (max-width: 767px) { .slide-list-thumbnail { width: 88px; } .slide-list-row { height: 76px; } .slide-row-body { padding: 8px 35px 8px 10px; } .slide-current-label, .slide-next-label { font-size: 7px; padding: 1px 3px; } }
</style>
