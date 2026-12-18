import { computed, type Ref } from 'vue';
import { toast } from 'vue-sonner';
import type { ClipDraftInput, ClipSourceRef, ClipTimeline, ClipTimelineItem, ClipTimelineTrack } from '../../../shared/clips';
import { textItem, type TextStyleId } from '@/lib/clip-editor';
import { endOf, makeItem, makeTrack, MAX_TIMELINE_MS, MIN_ITEM_MS } from '@/lib/clip-timeline';

export interface EditorMedia { source: ClipSourceRef; name: string; kind: 'video' | 'image' | 'audio'; durationMs: number }
interface Context {
  fields: ClipDraftInput;
  timeline: () => ClipTimeline;
  selected: () => { track: ClipTimelineTrack; item: ClipTimelineItem } | null;
  selectedId: Ref<string | null>;
  currentMs: () => number;
  seek: (ms: number) => void;
  itemCount: () => number;
  /** Wraps a timeline mutation as one undoable edit. */
  commit: (action: () => void) => void;
}
const LIMIT = 'This project has reached its media limit. Split it into another draft.';

/** New tracks, media and text layers in the clip editor, each one undoable. */
export function useClipInserts(context: Context) {
  const { fields, commit, itemCount } = context;
  const timeline = computed(() => context.timeline()), selected = computed(() => context.selected());

  function addTrack() {
    commit(() => {
      if (timeline.value.tracks.length >= 12) { toast.error('A project supports up to 12 tracks.'); return; }
      timeline.value.tracks.push(makeTrack('video', `Video ${timeline.value.tracks.filter(item => item.kind === 'video').length + 1}`));
    });
  }
  // Track zero is the primary sequence, not an interchangeable overlay: its
  // identity stays stable for gapless reordering, source trims and Add to main.
  function changeTrackOrder(direction: number) {
    const index = timeline.value.tracks.findIndex(track => track.id === selected.value?.track.id), next = index + direction;
    if (index <= 0 || next <= 0 || next >= timeline.value.tracks.length) return;
    commit(() => { const tracks = timeline.value.tracks; [tracks[index], tracks[next]] = [tracks[next]!, tracks[index]!]; });
  }
  function addSource(media: EditorMedia, overlay = false) {
    commit(() => {
      if (itemCount() >= 120 || timeline.value.tracks.flatMap(track => track.items).filter(item => item.kind !== 'text').length >= 64) { toast.error(LIMIT); return; }
      let track = media.kind === 'audio' ? timeline.value.tracks.find(value => value.kind === 'audio' && !value.locked) : overlay ? timeline.value.tracks.find((value, index) => index > 0 && value.kind === 'video' && !value.locked) : timeline.value.tracks[0];
      if (track?.locked) { toast.info('Unlock the main video track before adding clips to its sequence.'); return; }
      if (!track) { if (timeline.value.tracks.length >= 12) return; track = makeTrack(media.kind === 'audio' ? 'audio' : 'video', media.kind === 'audio' ? 'Audio' : 'Overlay'); timeline.value.tracks.push(track); }
      const length = media.kind === 'image' ? 5000 : Math.min(media.durationMs, MAX_TIMELINE_MS), item = makeItem(media.kind, media.name, length, media.source);
      item.startMs = overlay || media.kind === 'audio' ? Math.round(context.currentMs()) : Math.max(0, ...track.items.map(endOf));
      item.durationMs = Math.min(item.durationMs, MAX_TIMELINE_MS - item.startMs); if (item.durationMs < MIN_ITEM_MS) return;
      if (overlay) Object.assign(item, { x: .18, y: .18, width: .64, height: .64, muted: true });
      track.items.push(item); context.selectedId.value = item.id; context.seek(item.startMs);
    });
  }
  /** A text layer at the playhead, on a text track of its own (never the captions track). */
  function addText(style: TextStyleId) {
    commit(() => {
      const at = Math.round(context.currentMs()); if (MAX_TIMELINE_MS - at < MIN_ITEM_MS || itemCount() >= 120) return;
      let track = timeline.value.tracks.find(value => value.kind === 'text' && !value.locked && !value.items.some(item => item.captions));
      if (!track) { if (timeline.value.tracks.length >= 12) { toast.error('A project supports up to 12 tracks.'); return; } track = makeTrack('text', 'Text'); timeline.value.tracks.push(track); }
      const item = Object.assign(textItem(style, fields.format, Math.min(5000, MAX_TIMELINE_MS - at)), { startMs: at });
      track.items.push(item); context.selectedId.value = item.id;
    });
  }

  return { addTrack, changeTrackOrder, addSource, addText };
}
