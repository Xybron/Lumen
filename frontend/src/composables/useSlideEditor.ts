import { computed, ref, watch } from 'vue';
import { toast } from 'vue-sonner';
import { useWorkspaceDraftCache } from '@/composables/useWorkspaceDraftCache';
import { api, mediaUrl, type MediaLibraryFile } from '@/lib/api';
import { probeVideoDurationMs } from '@/lib/media-duration';
import { isMediaSlide, isPicture, mediaKind, pictureBackground, slideKind, switchSlideKind, type KeptSlideKinds } from '@/lib/slide-kinds';
import { MAX_MEDIA_BYTES } from '@/lib/studio/media-library';
import type { Background, Item, ItemType } from '@/types';

/** `creating`: the item is an unsaved draft that is only added on save. */
export interface SlideEditorProps { open: boolean; item: Item | null; playlistId?: string; creating?: boolean }

/** The private copy behind the slide window. Nothing here reaches the presentation until it is saved. */
export function useSlideEditor(props: Readonly<SlideEditorProps>) {
  const drafts = useWorkspaceDraftCache<Item>('slides');
  const cacheKey = computed(() => JSON.stringify([props.playlistId ?? '', props.item?.id, props.creating ? 'new' : 'saved']));
  const draft = ref<Item | null>(null), files = ref<MediaLibraryFile[]>([]);
  const uploading = ref(false), readingLength = ref(false), busy = computed(() => uploading.value || readingLength.value);
  let opened = '', kept: KeptSlideKinds = {}, lengthProbe = 0, ownDuration: number | undefined;
  const changed = computed(() => !!draft.value && JSON.stringify(draft.value) !== opened);
  const mediaMissing = computed(() => isMediaSlide(draft.value?.type) && !isPicture(draft.value?.background));

  const loadFiles = async () => { files.value = await api.listMedia('backgrounds').catch(() => files.value); };
  function stopReading() { lengthProbe++; readingLength.value = false; }
  watch(() => [props.open, props.item] as const, ([open, item]) => {
    if (!open || !item) return;
    const saved = JSON.parse(JSON.stringify(item)) as Item;
    saved.layout ??= 'general';
    opened = JSON.stringify(saved);
    draft.value = drafts.take(cacheKey.value) ?? saved;
    kept = {}; ownDuration = undefined;
    stopReading();
    void loadFiles();
  }, { immediate: true });

  function change(patch: Partial<Item>) {
    if ('durationMs' in patch) ownDuration = undefined;
    if (draft.value) Object.assign(draft.value, patch);
  }
  function changeBackground(patch: Partial<Background>) {
    if (draft.value?.background) draft.value.background = { ...draft.value.background, ...patch };
  }
  function changeKind(type: ItemType) {
    if (!draft.value || slideKind(draft.value.type) === type) return;
    stopReading();
    Object.assign(draft.value, switchSlideKind(draft.value, type, kept));
  }
  function choosePreset(background: Background) {
    stopReading();
    if (draft.value) draft.value.background = background;
  }

  /** A chosen file. On a media slide it also decides whether the slide is an image or a video. */
  function chooseFile(path: string, kind = mediaKind(path)) {
    const item = draft.value;
    if (!item || !kind) return;
    stopReading();
    if (item.background?.src !== path) item.document = undefined;
    item.background = pictureBackground(path, kind, item.type, item.background);
    if (!isMediaSlide(item.type)) return;
    item.type = kind;
    if (kind === 'video') void readVideoLength();
    else if (ownDuration !== undefined) { item.durationMs = ownDuration; ownDuration = undefined; }
  }
  /** Shows a video slide for exactly as long as its video. */
  async function readVideoLength(): Promise<number | null> {
    const item = draft.value, path = item?.background?.src, url = mediaUrl(path);
    if (!item || !url) return null;
    const probe = ++lengthProbe;
    readingLength.value = true;
    try {
      const ms = await probeVideoDurationMs(url);
      if (probe !== lengthProbe || draft.value !== item || item.type !== 'video' || item.background?.src !== path) return null;
      if (ms) { ownDuration ??= item.durationMs; item.durationMs = ms; }
      return ms;
    } finally {
      if (probe === lengthProbe) readingLength.value = false;
    }
  }
  async function upload(file: File) {
    const item = draft.value, kind = mediaKind(file.name);
    if (!item || uploading.value) return;
    if (!kind) return void toast.error('Choose an image or a video.');
    if (!file.size || file.size > MAX_MEDIA_BYTES) return void toast.error(file.size ? 'This file is larger than 512 MB. Choose a smaller file.' : 'This file is empty. Choose another file.');
    uploading.value = true;
    try {
      const { path } = await api.uploadMedia('backgrounds', file);
      // The window may show another slide by the time a large file arrives.
      if (draft.value === item && props.open) chooseFile(path, kind);
      await loadFiles();
    } catch (error) {
      toast.error((error as Error).message || 'This file could not be uploaded. Try again.');
    } finally {
      uploading.value = false;
    }
  }

  return {
    draft, files, uploading, readingLength, busy, changed, mediaMissing, loadFiles,
    change, changeBackground, changeKind, choosePreset, chooseFile, readVideoLength, upload,
    suspend: () => { if (draft.value) drafts.save(cacheKey.value, draft.value); },
    forget: () => drafts.clear(cacheKey.value),
  };
}
