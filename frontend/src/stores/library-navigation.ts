import { defineStore } from 'pinia';
import { watch } from 'vue';
import { useIdentityStore } from './identity';
import type { ClipWorkspace } from '../../../shared/clips';
import type { MediaLibraryAsset } from '@/lib/media-library';

interface MediaSnapshot { assets: MediaLibraryAsset[]; warning: string; scroll: number }
interface RecordingNavigation { search: string; filter: 'all' | 'ready'; view: 'grid' | 'list'; order: 'recent' | 'name'; sidebar: boolean; scroll: number }
interface EditorNavigation { tab: 'shorts' | 'captions' | 'media' | 'audio' | 'text' | 'transitions' | 'drafts'; search: string; mediaFilter: 'all' | 'video' | 'image'; inspector: boolean; timelineHeight: number }

/** In-memory navigation only. Mutations still use fresh server revisions; unsaved
 * editor timelines and playback state never enter this cache. */
export const useLibraryNavigationStore = defineStore('library-navigation', () => {
  const identity = useIdentityStore();
  let epoch = 0, media: MediaSnapshot | null = null, clips: ClipWorkspace | null = null;
  const recordings = new Map<string, RecordingNavigation>();
  const editors = new Map<string, EditorNavigation>();
  const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));
  function clear() { epoch++; media = null; clips = null; recordings.clear(); editors.clear(); }
  watch(() => identity.me?.id, clear, { flush: 'sync' });
  window.addEventListener('lumen:data-cleared', clear);
  window.addEventListener('lumen:library-imported', () => { epoch++; media = null; clips = null; });
  return {
    generation: () => epoch,
    media: () => media ? clone(media) : null,
    saveMedia: (value: MediaSnapshot, token: number) => { if (token === epoch && identity.isAuthenticated) media = clone(value); },
    clips: () => clips ? clone(clips) : null,
    saveClips: (value: ClipWorkspace, token: number) => { if (token === epoch && identity.isAuthenticated) clips = clone(value); },
    recordings: (collection: string) => { const value = recordings.get(collection); return value ? { ...value } : null; },
    saveRecordings: (collection: string, value: RecordingNavigation, token: number) => { if (token === epoch && identity.isAuthenticated) recordings.set(collection, { ...value }); },
    editor: (key: string) => editors.get(key),
    saveEditor: (key: string, value: EditorNavigation, token: number) => { if (token !== epoch || !identity.isAuthenticated) return; editors.delete(key); editors.set(key, { ...value }); if (editors.size > 20) editors.delete(editors.keys().next().value!); },
  };
});
