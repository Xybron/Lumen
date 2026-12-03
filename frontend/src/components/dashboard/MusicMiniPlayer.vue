<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { VueDraggable } from 'vue-draggable-plus';
import { AudioLines, CirclePlay, FolderOpen, GripVertical, Headphones, ListMusic, LoaderCircle, Pause, Play, Plus, Repeat, Repeat1, SkipForward, Upload, Volume2, X } from 'lucide-vue-next';
import EmptyStateIcon from '@/components/empty-state/EmptyStateIcon.vue';
import { Slider } from '@/components/ui/slider';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import MediaImagePicker from '@/components/media/MediaImagePicker.vue';
import { useMusicStore } from '@/stores/music';
import { useContentStore } from '@/stores/content';
import { useIdentityStore } from '@/stores/identity';
import { api } from '@/lib/api';
import { mediaAssetReference, mediaDuration, mediaLibraryApi, type MediaLibraryAsset } from '@/lib/media-library';
import { mediaDisplayName } from '@/lib/studio/media-library';
import { toast } from 'vue-sonner';
import type { MusicMode } from '@/types';

// The picker is a second root; layout attributes belong on the player.
defineOptions({ inheritAttrs: false });
const music = useMusicStore(), content = useContentStore(), identity = useIdentityStore();
const queueOpen = ref(false), mediaPickerOpen = ref(false), uploading = ref(false);
const fileInput = ref<HTMLInputElement | null>(null);
const mediaAssets = ref<MediaLibraryAsset[]>([]);
const canEdit = computed(() => identity.can('*', 'author'));
const currentTrack = computed(() => music.currentTrack ?? content.content.music.current ?? content.content.music.queue[0]);
const normalizePath = (path: string) => path.replace(/^\/?media\//, '').replace(/^\//, '');
const mediaByPath = computed(() => new Map(mediaAssets.value.map(asset => [normalizePath(mediaAssetReference(asset)), asset])));
function trackName(track: string) {
  return mediaByPath.value.get(normalizePath(track))?.displayName || mediaDisplayName(track.split('/').pop() || track).replace(/\.[^.]+$/, '');
}
function trackDuration(track: string) { return mediaDuration(mediaByPath.value.get(normalizePath(track))?.durationMs); }
const playerName = computed(() => currentTrack.value ? trackName(currentTrack.value) : 'No track selected');
const playbackStatus = computed(() => music.starting ? 'Preparing' : music.playing ? 'Playing' : music.currentTrack ? 'Paused' : 'Ready');

// Metadata is optional: a failed library lookup must not prevent playback.
let metadataRequest = 0;
async function refreshMetadata() {
  const request = ++metadataRequest;
  try { const result = await mediaLibraryApi.list(); if (request === metadataRequest) mediaAssets.value = result.assets.filter(asset => asset.kind === 'audio'); }
  catch { /* File names remain available offline or without library access. */ }
}
watch(queueOpen, open => { if (open) void refreshMetadata(); });
watch(() => identity.me?.id, () => { metadataRequest++; mediaAssets.value = []; });

async function chooseTrack(asset: MediaLibraryAsset) {
  if (!canEdit.value || asset.origin !== 'library' || asset.kind !== 'audio') return;
  const path = mediaAssetReference(asset);
  const saved = await content.save(draft => {
    if (!draft.music.queue.some(track => normalizePath(track) === normalizePath(path))) draft.music.queue.push(path);
    if (!draft.music.current) draft.music.current = path;
  });
  if (saved) {
    mediaPickerOpen.value = false; queueOpen.value = true;
    toast.success(`Added “${asset.displayName}” to music.`);
    void refreshMetadata();
  }
}
function openMedia() { queueOpen.value = false; mediaPickerOpen.value = true; }
function setVolume(values: number[] | undefined) { if (canEdit.value && values?.length) void content.updateMusic({ volume: values[0] }); }
const MODES: { value: MusicMode; label: string; icon: typeof Repeat }[] = [
  { value: 'off', label: 'Play once', icon: CirclePlay },
  { value: 'loop', label: 'Repeat track', icon: Repeat1 },
  { value: 'playlist', label: 'Play queue', icon: ListMusic },
  { value: 'repeat-queue', label: 'Repeat queue', icon: Repeat },
];
function setMode(mode: MusicMode) { if (canEdit.value) void content.updateMusic({ mode }); }
async function onUpload(event: Event) {
  const files = Array.from((event.target as HTMLInputElement).files ?? []);
  if (!canEdit.value || !files.length) return;
  uploading.value = true;
  try {
    for (const file of files) {
      if (!canEdit.value) break;
      try {
        const { path } = await api.uploadMedia('music', file);
        const saved = await content.save(draft => {
          if (!draft.music.queue.includes(path)) draft.music.queue.push(path);
          if (!draft.music.current) draft.music.current = path;
        });
        if (saved) toast.success(`Added “${file.name}” to music.`);
      } catch (error) { toast.error(`Upload failed: ${(error as Error).message}`); }
    }
  } finally {
    uploading.value = false;
    if (fileInput.value) fileInput.value.value = '';
    void refreshMetadata();
  }
}

// Sortable reports the movement; only the store persists a reordered queue.
const localQueue = computed({ get: () => content.content.music.queue, set: () => {} });
async function onQueueSorted(event: { oldIndex?: number; newIndex?: number }) {
  if (!canEdit.value || typeof event.oldIndex !== 'number' || typeof event.newIndex !== 'number') return;
  await music.reorderTrack(event.oldIndex, event.newIndex);
}
async function reorderWithKeyboard(event: KeyboardEvent, track: string) {
  if (!canEdit.value || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault(); event.stopPropagation();
  const index = music.queue.indexOf(track), target = index + (event.key === 'ArrowUp' ? -1 : 1);
  if (target >= 0 && target < music.queue.length) await music.reorderTrack(index, target);
}
</script>

<template>
  <TooltipProvider :delay-duration="300" :skip-delay-duration="100">
  <div v-bind="$attrs" class="music-mini-player" @keydown="!['Tab', 'Escape'].includes($event.key) && $event.stopPropagation()">
    <Tooltip>
      <TooltipTrigger as-child><button type="button" class="music-player-play" :disabled="!canEdit || music.starting || !currentTrack" :aria-label="music.starting ? 'Preparing music' : music.playing ? 'Pause music' : 'Play music'" @click="music.toggle"><LoaderCircle v-if="music.starting" :size="15" class="animate-spin" /><Pause v-else-if="music.playing" :size="15" /><Play v-else :size="15" /></button></TooltipTrigger>
      <TooltipContent>{{ music.starting ? 'Preparing music' : music.playing ? 'Pause music' : 'Play music' }}</TooltipContent>
    </Tooltip>
    <Tooltip>
      <TooltipTrigger as-child><button type="button" class="music-player-next" :disabled="!canEdit || music.starting || music.queue.length < 2" aria-label="Next track" @click="music.skip()"><SkipForward :size="15" /></button></TooltipTrigger>
      <TooltipContent>Next track</TooltipContent>
    </Tooltip>
    <Popover v-model:open="queueOpen">
      <PopoverTrigger as-child><button type="button" class="music-player-track" aria-label="Open music queue"><strong>{{ playerName }}</strong><span>Music<span v-if="currentTrack"> · {{ playbackStatus }}</span></span></button></PopoverTrigger>
      <PopoverContent class="music-queue-popover" align="end" :side-offset="10" aria-label="Music queue" @keydown="!['Tab', 'Escape'].includes($event.key) && $event.stopPropagation()">
        <header class="music-queue-header">
          <div class="music-queue-heading"><ListMusic :size="17" /><h3>Music queue</h3><span class="music-queue-count">{{ music.queue.length }}</span></div>
          <DropdownMenu :modal="false">
            <DropdownMenuTrigger as-child><button type="button" class="music-queue-add" :disabled="!canEdit || uploading"><LoaderCircle v-if="uploading" :size="15" class="animate-spin" /><Plus v-else :size="15" />{{ uploading ? 'Adding…' : 'Add music' }}</button></DropdownMenuTrigger>
            <DropdownMenuContent class="min-w-44" align="end">
              <DropdownMenuItem @select="openMedia"><FolderOpen :size="16" />Media library</DropdownMenuItem>
              <DropdownMenuItem @select="fileInput?.click()"><Upload :size="16" />Upload audio</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </header>
        <div class="music-queue-mode-row">
          <span>Playback</span>
          <div class="music-queue-modes" role="group" aria-label="Playback mode">
            <Tooltip v-for="mode in MODES" :key="mode.value" :delay-duration="300">
              <TooltipTrigger as-child><button type="button" class="music-queue-mode" :disabled="!canEdit" :aria-label="mode.label" :aria-pressed="content.content.music.mode === mode.value" @click="setMode(mode.value)"><component :is="mode.icon" :size="18" /></button></TooltipTrigger>
              <TooltipContent :side-offset="7">{{ mode.label }}</TooltipContent>
            </Tooltip>
          </div>
        </div>
        <div v-if="!music.queue.length" class="music-queue-empty"><span class="music-queue-empty-icon"><EmptyStateIcon subject="audio" :size="22" /></span><strong>Your queue is empty</strong><span>Add music for your service.</span></div>
        <VueDraggable v-else v-model="localQueue" handle=".track-handle" :disabled="!canEdit" :animation="160" :scroll="true" :scroll-sensitivity="48" :scroll-speed="8" ghost-class="music-queue-ghost" class="music-queue-tracks" role="list" aria-label="Tracks in playback order" @end="onQueueSorted">
          <div v-for="track in music.queue" :key="track" class="music-queue-track" :class="{ 'is-current': currentTrack === track }" role="listitem" :data-track="track">
            <button type="button" class="track-handle" :disabled="!canEdit" :aria-label="`Reorder ${trackName(track)}`" title="Drag or use arrow keys to reorder" @keydown="reorderWithKeyboard($event, track)"><GripVertical :size="14" /></button>
            <button type="button" class="music-queue-track-name" :disabled="!canEdit || music.starting" :aria-label="`Play ${trackName(track)}`" :title="trackName(track)" @click="music.jumpToTrack(track)"><strong>{{ trackName(track) }}</strong><span>{{ currentTrack === track ? playbackStatus : 'Queued' }}</span></button>
            <span v-if="trackDuration(track)" class="music-queue-duration">{{ trackDuration(track) }}</span>
            <Tooltip><TooltipTrigger as-child><button type="button" class="music-queue-remove" :disabled="!canEdit" :aria-label="`Remove ${trackName(track)} from queue`" @click="music.removeTrack(track)"><X :size="14" /></button></TooltipTrigger><TooltipContent>Remove from queue</TooltipContent></Tooltip>
          </div>
        </VueDraggable>
        <footer class="music-queue-footer"><span><AudioLines :size="14" />Program mix</span><Tooltip><TooltipTrigger as-child><button type="button" class="music-queue-monitor" :disabled="!canEdit" :aria-pressed="music.monitorEnabled" aria-label="Monitor music locally" @click="music.setMonitorEnabled(!music.monitorEnabled)"><Headphones :size="16" />Monitor</button></TooltipTrigger><TooltipContent>Listen locally with headphones</TooltipContent></Tooltip></footer>
      </PopoverContent>
    </Popover>
    <div class="music-player-volume"><Volume2 :size="14" aria-hidden="true" /><Slider aria-label="Music volume" :disabled="!canEdit" :model-value="[music.volume]" :min="0" :max="1" :step="0.01" @update:model-value="setVolume" /></div>
  </div>
  </TooltipProvider>
  <input ref="fileInput" type="file" class="hidden" accept="audio/*" multiple @change="onUpload" />
  <MediaImagePicker v-model:open="mediaPickerOpen" :accepted-kinds="['audio']" @select="chooseTrack" />
</template>

<style scoped>
.music-mini-player{display:flex;align-items:center;gap:6px;min-width:0;width:100%;min-height:52px;padding:8px;border:1px solid var(--border-hair);border-radius:12px;background:var(--surface-1,#151719)}
.music-mini-player button,.music-queue-popover button{display:inline-flex;align-items:center;justify-content:center;gap:7px;border:0;border-radius:8px;transition:background-color 160ms ease,color 160ms ease}
.music-mini-player button:focus-visible,.music-queue-popover button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.music-mini-player button:disabled,.music-queue-popover button:disabled{opacity:.4;cursor:default}
.music-player-play{width:32px;height:32px;flex-shrink:0;background:var(--surface-3,#25272b);color:var(--text-primary)}
.music-player-next{width:26px;height:32px;flex-shrink:0;color:var(--text-muted)}
.music-player-next:hover,.music-player-play:hover{background:var(--surface-3,#25272b)}
.music-mini-player .music-player-track{flex:1;min-width:0;align-items:flex-start;flex-direction:column;gap:1px;padding:2px 4px;text-align:left}
.music-player-track strong{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;font-weight:500;color:var(--text-primary)}
.music-player-track>span{font-size:11px;color:var(--text-muted)}
.music-player-volume{display:flex;align-items:center;gap:7px;width:78px;flex-shrink:0;color:var(--text-muted)}
.music-player-volume>svg{flex-shrink:0}
:global(.music-queue-popover){width:390px;max-width:calc(100vw - 24px);padding:18px 14px 10px;gap:0!important;border-radius:16px;background:var(--surface-2,#1b1d20);overflow-y:auto}
.music-queue-header{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 2px 18px;flex-shrink:0}
.music-queue-heading{display:flex;align-items:center;gap:8px;min-width:0;color:var(--text-muted)}
.music-queue-heading h3{font-size:14px;line-height:1.3;font-weight:600;color:var(--text-primary);white-space:nowrap;margin:0}
.music-queue-count{display:grid;place-items:center;min-width:20px;min-height:20px;padding:0 4px;border-radius:6px;background:var(--surface-3,#25272b);color:var(--text-muted);font-size:11px;font-variant-numeric:tabular-nums}
.music-queue-add{min-height:34px;padding:7px 10px;font-size:12px;white-space:nowrap;background:var(--accent-soft,rgba(221,251,115,.09));color:var(--accent)}
.music-queue-add:hover{background:var(--accent-soft-hover,rgba(221,251,115,.15))}
.music-queue-mode-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:0 4px 16px;color:var(--text-muted);font-size:12px;flex-shrink:0}
.music-queue-modes{display:flex;align-items:center;gap:4px;padding:4px;background:var(--surface-1,#151719);border-radius:11px}
.music-queue-mode{width:36px;height:34px;padding:8px;color:var(--text-muted)}
.music-queue-mode:hover{background:var(--surface-3,#25272b)}
.music-queue-popover .music-queue-mode[aria-pressed=true]{color:var(--accent);background:var(--accent-soft,rgba(221,251,115,.09))!important;box-shadow:none!important}
.music-queue-tracks{display:flex;flex-direction:column;gap:4px;max-height:min(320px,45dvh);min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:2px;flex-shrink:0}
.music-queue-track{display:flex;align-items:center;gap:8px;min-height:60px;padding:9px 6px;border-radius:10px;transition:background-color 160ms ease}
.music-queue-track.is-current{background:var(--accent-soft,rgba(221,251,115,.09))}
.music-queue-popover .track-handle{width:16px;min-height:32px;padding:0;flex-shrink:0;color:var(--text-subtle);cursor:grab}
.track-handle:active{cursor:grabbing}
.music-queue-popover .music-queue-track-name{flex:1;min-width:0;align-items:flex-start;flex-direction:column;gap:3px;text-align:left;padding:2px 0}
.music-queue-track-name strong{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:500;color:var(--text-primary)}
.music-queue-track-name span{font-size:11px;color:var(--text-muted)}
.is-current .music-queue-track-name strong,.is-current .music-queue-track-name span{color:var(--accent)}
.music-queue-duration{font-size:11px;font-variant-numeric:tabular-nums;color:var(--text-muted);flex-shrink:0}
.music-queue-remove{width:30px;min-height:30px;padding:7px;color:var(--text-muted);flex-shrink:0}
.music-queue-remove:hover{background:var(--surface-3,#25272b);color:var(--text-primary)}
.music-queue-ghost{opacity:.3}
.music-queue-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:6px;min-height:170px;flex-shrink:0}
.music-queue-empty-icon{display:grid;place-items:center;width:42px;height:42px;margin-bottom:6px;border-radius:12px;background:var(--surface-3,#25272b)}
.music-queue-empty strong{font-size:13px;font-weight:500;color:var(--text-primary)}
.music-queue-empty>span:last-child{font-size:12px;color:var(--text-muted)}
.music-queue-footer{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:12px;padding:10px 2px 0;border-top:1px solid var(--border-hair);flex-shrink:0}
.music-queue-footer>span{display:flex;align-items:center;gap:7px;font-size:11px;color:var(--text-muted)}
.music-queue-monitor{min-height:34px;padding:7px 8px;font-size:12px;color:var(--text-muted)}
.music-queue-monitor:hover{background:var(--surface-3,#25272b)}
.music-queue-popover .music-queue-monitor[aria-pressed=true]{color:var(--accent);background:var(--accent-soft,rgba(221,251,115,.09))!important;box-shadow:none!important}
@media(max-width:380px){:global(.music-queue-popover){padding:16px 10px 10px}.music-queue-heading{gap:6px}.music-queue-add{padding:7px 8px}.music-player-volume{width:64px}.music-player-volume>svg{display:none}}
@media(pointer:coarse){.music-mini-player button,.music-queue-popover button{min-height:44px}.music-queue-mode,.music-player-play,.music-player-next,.music-queue-remove{min-width:44px}.music-queue-modes{gap:2px}.music-queue-popover .track-handle{min-width:24px}}
@media(prefers-reduced-motion:reduce){.music-mini-player *,.music-queue-popover *{transition:none!important}}
</style>
