<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { Check, FileText, Film, Images, Upload } from 'lucide-vue-next';
import { Notice } from '@/components/ui/notice';
import { useIdentityStore } from '@/stores/identity';
import { mediaUrl, type MediaLibraryFile } from '@/lib/api';
import { mediaExtensions, mediaFileLabel } from '@/lib/studio/media-library';
import type { Item } from '@/types';

/** Recent images and videos side by side, with the library and an upload one click away. */
const props = defineProps<{ files: MediaLibraryFile[]; selected?: string; uploading: boolean; notice?: string; source?: Item['document'] }>();
const emit = defineEmits<{ choose: [path: string]; library: []; upload: [file: File] }>();
const identity = useIdentityStore(), grid = ref<HTMLElement | null>(null);
const recent = computed(() => props.files.filter(file => mediaExtensions.image.test(file.name) || mediaExtensions.video.test(file.name))
  .sort((a, b) => (b.modifiedAt ?? '').localeCompare(a.modifiedAt ?? '')));
const name = computed(() => {
  if (!props.selected) return '';
  const file = props.files.find(file => file.path === props.selected);
  if (file) return mediaFileLabel(file);
  const last = props.selected.split('/').pop() || props.selected;
  try { return decodeURIComponent(last).replace(/^\d{13}-/, ''); } catch { return last; }
});
// The chosen file is in sight when the window opens, wherever it is in the list.
watch(() => recent.value.length, async () => { await nextTick(); grid.value?.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest' }); }, { immediate: true });
function pickFile(event: Event) {
  const input = event.target as HTMLInputElement, file = input.files?.[0];
  input.value = '';
  if (file) emit('upload', file);
}
</script>

<template>
  <div class="slide-media">
    <div class="slide-media-actions">
      <button v-if="identity.can('*', 'author')" type="button" class="slide-button" data-slide-focus :disabled="uploading" @click="emit('library')"><Images :size="15" />Choose from Media</button>
      <label class="slide-button" :class="{ 'is-disabled': uploading }"><Upload :size="15" />{{ uploading ? 'Uploading…' : 'Upload' }}<input type="file" accept=".png,.jpg,.jpeg,.webp,.gif,.mp4,.webm,.mov,.m4v" :disabled="uploading" aria-label="Upload slide media" @change="pickFile" /></label>
    </div>
    <Notice v-if="notice" tone="warning" :message="notice" />
    <p v-if="source" class="slide-media-name"><FileText :size="14" /><span :title="source.sourceName">{{ source.type === 'pdf' ? 'PDF' : 'PowerPoint' }} · {{ source.sourceName }}</span><small>{{ source.page }} of {{ source.totalPages }}</small></p>
    <p v-else-if="name" class="slide-media-name"><Check :size="14" /><span :title="name">{{ name }}</span></p>
    <div v-if="recent.length" ref="grid" class="slide-media-grid" role="group" aria-label="Recent media">
      <button v-for="file in recent" :key="file.path" type="button" data-selection-swatch :aria-label="`Use ${mediaFileLabel(file)}`" :title="mediaFileLabel(file)" :aria-pressed="selected === file.path" @click="emit('choose', file.path)">
        <img v-if="file.thumbnail || mediaExtensions.image.test(file.name)" :src="mediaUrl(file.thumbnail || file.path)" alt="" loading="lazy" /><span v-else>{{ mediaFileLabel(file) }}</span>
        <Film v-if="mediaExtensions.video.test(file.name)" :size="13" class="slide-media-video" /><i v-if="selected === file.path"><Check :size="12" /></i>
      </button>
    </div>
    <p v-else class="slide-media-empty">Images and videos you add show up here.</p>
  </div>
</template>
