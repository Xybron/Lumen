<script setup lang="ts">
import { computed } from 'vue';
import { Layers, Plus, Search, Upload } from 'lucide-vue-next';
import { SkeletonIndicator } from '@/components/ui/skeleton';
import EditorMediaThumbnail from './EditorMediaThumbnail.vue';
import type { ClipWorkspace } from '../../../../shared/clips';
import type { EditorMedia } from '@/composables/useClipEdits';
import { clipsApi } from '@/lib/clips';
import { mediaDuration } from '@/lib/media-library';

const props = defineProps<{ workspace: ClipWorkspace | null; disabled: boolean; importing: boolean; progress: number }>();
const search = defineModel<string>('search', { required: true }), filter = defineModel<'all' | 'video' | 'image'>('filter', { required: true });
const emit = defineEmits<{ add: [media: EditorMedia, overlay: boolean]; import: [] }>();
const FILTERS = [{ id: 'all', label: 'All' }, { id: 'video', label: 'Video' }, { id: 'image', label: 'Images' }] as const;
const items = computed(() => {
  const originals = (props.workspace?.recordings ?? []).filter(item => item.status === 'complete').map(item => ({ source: { kind: 'recording' as const, id: item.id }, name: item.name, kind: 'video' as const, durationMs: item.durationMs, url: clipsApi.media(item.id), poster: item.posterReady ? clipsApi.poster(item.id) : '' }));
  const imported = (props.workspace?.assets ?? []).filter(item => item.kind !== 'audio').map(item => ({ source: { kind: 'asset' as const, id: item.id }, name: item.name, kind: item.kind, durationMs: item.durationMs, url: clipsApi.asset(item.id), poster: '' }));
  const text = search.value.trim().toLowerCase();
  return [...originals, ...imported].filter(item => item.name.toLowerCase().includes(text) && (filter.value === 'all' || item.kind === filter.value));
});
</script>

<template>
  <div class="nle-bin-scroll nle-media-panel">
    <button class="clip-button nle-wide-button" :disabled="disabled || importing" @click="emit('import')"><Upload :size="13" />Import</button>
    <div v-if="importing" class="nle-upload-busy" role="status"><SkeletonIndicator />Importing {{ Math.round(progress * 100) }}%</div>
    <label data-field-group class="nle-bin-search"><Search :size="13" /><input v-model="search" aria-label="Search project media" placeholder="Search" /></label>
    <div class="short-segments" role="group" aria-label="Show"><button v-for="option in FILTERS" :key="option.id" type="button" :aria-pressed="filter === option.id" @click="filter = option.id">{{ option.label }}</button></div>
    <div class="nle-media-grid">
      <article v-for="item in items" :key="`${item.source.kind}:${item.source.id}`" class="nle-media-card">
        <button class="nle-media-thumb" :aria-label="`Add ${item.name} to timeline`" :disabled="disabled" @click="emit('add', item, false)"><EditorMediaThumbnail :url="item.url" :kind="item.kind" :poster="item.poster" /><span v-if="item.kind !== 'image'">{{ mediaDuration(item.durationMs) }}</span></button>
        <div class="nle-media-meta">
          <strong :title="item.name">{{ item.name }}</strong>
          <button class="clip-icon-button" :aria-label="`Add ${item.name} to main sequence`" title="Add to the end" :disabled="disabled" @click="emit('add', item, false)"><Plus :size="14" /></button>
          <button class="clip-icon-button" :aria-label="`Overlay ${item.name}`" title="Add on top, at the playhead" :disabled="disabled" @click="emit('add', item, true)"><Layers :size="14" /></button>
        </div>
      </article>
    </div>
    <p v-if="!items.length" class="nle-empty-note">{{ search ? 'Nothing matches your search.' : 'Import videos and images to use them here.' }}</p>
  </div>
</template>
