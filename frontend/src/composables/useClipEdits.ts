import { computed, ref, type Ref } from 'vue';
import { toast } from 'vue-sonner';
import type { ClipDraftInput, ClipFormat, ClipTimeline, ClipTimelineItem, ClipTimelineTrack, ClipTranscriptWord } from '../../../shared/clips';
import { fitCaptions } from '@/lib/clip-captions';
import { typeScale } from '@/lib/clip-editor';
import { carryLifted, clearDetachedCuts, followMain, isPacked, packSequence } from '@/lib/clip-ripple';
import { reshapeCaptions } from '@/lib/short-edits';
import { applyTransition, applyTransitionToAll, detachTransitionLinks, normalizeTrackTransitions, orderedTransitionItems } from '@/lib/clip-transitions';
import { clamp, clipId, copyTimeline, endOf, findItem, MAX_TIMELINE_MS, MIN_ITEM_MS, reorderSequence, splitItem, timelineDuration } from '@/lib/clip-timeline';
import { useClipInserts } from './useClipInserts';
import { useEditHistory } from './useEditHistory';

export type { EditorMedia } from './useClipInserts';
interface Context {
  fields: ClipDraftInput;
  recordingId: () => string;
  /** False while loading, read-only or blocked by an export. */
  editable: () => boolean;
  selectedId: Ref<string | null>;
  currentMs: () => number;
  pause: () => void;
  seek: (ms: number) => void;
  sourceDuration: (item: ClipTimelineItem) => number;
  /** An edit was recorded: save it soon. */
  changed: () => void;
  /** A recording's transcript words, to caption speech an edit newly shows. */
  transcript?: (recordingId: string) => readonly ClipTranscriptWord[] | undefined;
}

/** Every timeline edit, each one undoable. Gestures (drags) become one step. */
export function useClipEdits(context: Context) {
  const { fields } = context;
  const timeline = computed(() => fields.timeline!);
  const duration = computed(() => timelineDuration(timeline.value));
  const selected = computed(() => findItem(timeline.value, context.selectedId.value));
  const canEditItem = computed(() => context.editable() && !selected.value?.track.locked);
  const magnet = ref(true), history = useEditHistory({ ...context, restored: () => { if (!selected.value) context.selectedId.value = null; } });
  const { commit, beginGesture, endGesture } = history;

  const itemCount = () => timeline.value.tracks.reduce((total, track) => total + track.items.length, 0);
  function syncLegacy() {
    const original = timeline.value.tracks[0]?.items.find(item => item.source?.kind === 'recording' && item.source.id === context.recordingId());
    if (original) Object.assign(fields, { inMs: original.inMs, outMs: original.inMs + original.durationMs, fit: original.fit, positionX: original.positionX, positionY: original.positionY });
  }
  const isMain = (track: ClipTimelineTrack) => track.id === timeline.value.tracks[0]?.id;
  /** Other tracks follow a main-track edit made since `before`; with the magnet on the main track closes up first. Returns where an old moment is now. */
  function follow(before: ClipTimeline, ordered = true, heads?: Record<string, number>, skip?: ReadonlySet<string>) {
    const main = timeline.value.tracks[0]; if (magnet.value && ordered && main) packSequence(main);
    const place = followMain(before, timeline.value, { packed: magnet.value, ordered, heads, skip, sourceDuration: context.sourceDuration, transcript: context.transcript });
    if (!selected.value) context.selectedId.value = null;
    return place;
  }
  /** Turning the magnet on closes the main track's gaps, as one undoable step. */
  function setMagnet(on: boolean) { magnet.value = on; const main = timeline.value.tracks[0]; if (on && main && !main.locked && !isPacked(main)) commit(() => follow(copyTimeline(timeline.value))); }
  function normalizeTiming(track: ClipTimelineTrack, before: ClipTimelineTrack) {
    const result = normalizeTrackTransitions(track);
    if (result?.applied === false) { Object.assign(track, before); toast.info(result.reason || 'This timing change would extend the project past two hours.'); return false; }
    return true;
  }
  /** A change made live during a gesture; the gesture records it as one step. */
  function rawPatch(id: string, patch: Partial<ClipTimelineItem>) {
    const entry = findItem(timeline.value, id); if (!entry || entry.track.locked || !context.editable()) return;
    const before = 'durationMs' in patch || 'inMs' in patch ? copyTimeline(entry.track) : null;
    if ('startMs' in patch) detachTransitionLinks(entry.track, id);
    Object.assign(entry.item, patch);
    if (before) normalizeTiming(entry.track, before);
    if (entry.item.captions && 'durationMs' in patch) entry.item.captions = fitCaptions(entry.item.captions, 0, entry.item.durationMs);
    if ('startMs' in patch) clearDetachedCuts(entry.track);
    syncLegacy();
  }
  function patch(value: Partial<ClipTimelineItem>) { const id = selected.value?.item.id; if (id) commit(() => rawPatch(id, value)); }
  function nudge(id: string, dx: number, dy: number) {
    const item = findItem(timeline.value, id)?.item; if (!item) return;
    commit(() => rawPatch(id, { x: Math.round(clamp(item.x + dx, 0, 1 - item.width) * 1000) / 1000, y: Math.round(clamp(item.y + dy, 0, 1 - item.height) * 1000) / 1000 }));
  }
  /** A new frame shape keeps captions in place and titles the same size relative to the frame. */
  function setFormat(value: ClipFormat) {
    const from = fields.format; if (from === value) return;
    commit(() => {
      reshapeCaptions(timeline.value, from, value);
      for (const track of timeline.value.tracks) for (const item of track.items) if (item.kind === 'text' && item.font && !item.captions && !track.locked) item.fontSize = Math.round(clamp(item.fontSize * typeScale(value) / typeScale(from), 12, 300));
      fields.format = value;
    });
  }
  function trimItem(id: string, side: 'in' | 'out', delta: number) {
    const entry = findItem(timeline.value, id), baselineEntry = history.baseline() ? findItem(history.baseline()!, id) : null, origin = baselineEntry?.item ?? entry?.item;
    if (!entry || !origin || entry.track.locked || !context.editable()) return;
    const before = copyTimeline(entry.track), all = isMain(entry.track) ? history.baseline() ?? copyTimeline(timeline.value) : null, ripple = !!all && magnet.value;
    const still = origin.kind === 'text' || origin.kind === 'image', room = ripple ? MAX_TIMELINE_MS - timelineDuration(all!) : Infinity;
    // Every pointer delta is measured from pointer-down. Restore the same cut
    // metadata and following clips before normalising, so dragging out and back
    // also restores a temporarily shortened (or removed) transition and fades.
    if (baselineEntry?.track.id === entry.track.id) { Object.assign(entry.track, copyTimeline(baselineEntry.track)); entry.item = entry.track.items.find(item => item.id === id)!; }
    if (side === 'in') {
      // With the magnet the clip keeps its place while its first frame changes, so it can reach back to the start of its media.
      const change = Math.round(clamp(delta, ripple ? -Math.min(still ? room : origin.inMs, room) : still ? -origin.startMs : -Math.min(origin.inMs, origin.startMs), origin.durationMs - MIN_ITEM_MS));
      Object.assign(entry.item, { inMs: still ? 0 : origin.inMs + change, startMs: origin.startMs + (ripple ? 0 : change), durationMs: origin.durationMs - change });
    } else entry.item.durationMs = Math.round(clamp(origin.durationMs + delta, MIN_ITEM_MS, Math.min(context.sourceDuration(origin) - origin.inMs, MAX_TIMELINE_MS - origin.startMs, origin.durationMs + room)));
    if (origin.captions) entry.item.captions = fitCaptions(origin.captions, entry.item.startMs - origin.startMs, entry.item.durationMs);
    if (!ripple) normalizeTiming(entry.track, before);
    if (all) follow(all, true, still && side === 'in' ? { [id]: origin.durationMs - entry.item.durationMs } : undefined);
    syncLegacy();
    // The picture shows the frame at the edge being trimmed.
    context.seek(side === 'in' ? entry.item.startMs : Math.max(entry.item.startMs, endOf(entry.item) - 1));
  }
  function trimToPlayhead(side: 'in' | 'out') {
    const item = selected.value?.item; if (!item) return;
    beginGesture(); trimItem(item.id, side, context.currentMs() - (side === 'in' ? item.startMs : endOf(item))); endGesture();
  }
  function moveItem(id: string, startMs: number, trackId: string, reorder: boolean) {
    const entry = findItem(timeline.value, id), target = timeline.value.tracks.find(track => track.id === trackId);
    if (!entry || !target || entry.track.locked || target.locked || !context.editable()) return;
    const compatible = entry.item.kind === 'audio' ? target.kind === 'audio' : entry.item.kind === 'text' ? target.kind === 'text' : target.kind === 'video';
    if (!compatible) return;
    const toMain = isMain(target), sequence = toMain && (reorder || magnet.value);
    if (entry.track.id !== target.id) { detachTransitionLinks(entry.track, id); entry.track.items = entry.track.items.filter(item => item.id !== id); target.items.push(entry.item); clearDetachedCuts(entry.track); }
    // With the magnet a clip dropped on the main track goes into its sequence; anywhere else it goes where it is dropped.
    if (sequence) reorderSequence(target, id, startMs);
    else { detachTransitionLinks(target, id); entry.item.startMs = Math.round(clamp(startMs, 0, MAX_TIMELINE_MS - entry.item.durationMs)); clearDetachedCuts(target); }
    const baseline = history.baseline(), fromMain = !!baseline?.tracks[0]?.items.some(item => item.id === id);
    if (!baseline || !(fromMain || toMain || isMain(entry.track))) return;
    // A clip lifted off the main track leaves no gap with the magnet, and what lay over it goes with it.
    if (magnet.value && !toMain) { follow(baseline); carryLifted(baseline, timeline.value, id); }
    // Captions keep to the moved speech; with the magnet, items over one moved clip go with it.
    else follow(baseline, false);
  }
  function split() {
    if (!selected.value) return;
    if (itemCount() >= 120) { toast.error('Use no more than 120 clips in a project.'); return; }
    commit(() => {
      const left = selected.value!.item, id = splitItem(timeline.value, left.id, context.currentMs()), right = id ? findItem(timeline.value, id)?.item : null;
      if (id) context.selectedId.value = id; else toast.info('Place the playhead inside the selected clip to split it.');
      if (right?.captions && left.captions) { right.captions = fitCaptions(left.captions, right.startMs - left.startMs, right.durationMs); left.captions = fitCaptions(left.captions, 0, left.durationMs); }
      syncLegacy();
    });
  }
  function remove() {
    const entry = selected.value; if (!entry || entry.track.locked) return;
    commit(() => {
      const before = isMain(entry.track) ? copyTimeline(timeline.value) : null;
      detachTransitionLinks(entry.track, entry.item.id); entry.track.items = entry.track.items.filter(item => item.id !== entry.item.id); context.selectedId.value = null;
      if (before) context.seek(follow(before)(context.currentMs()));
    });
  }
  function duplicate() {
    const entry = selected.value; if (!entry || entry.track.locked) return;
    commit(() => {
      if (itemCount() >= 120) return;
      const copy = { ...copyTimeline(entry.item), id: clipId('item'), startMs: endOf(entry.item) }; delete copy.transitionIn;
      if (endOf(copy) > MAX_TIMELINE_MS) return;
      // With the magnet, a main-track copy goes in right after its original and the clips after it move along.
      const before = magnet.value && isMain(entry.track) ? copyTimeline(timeline.value) : null, order = orderedTransitionItems(entry.track);
      if (before) { order.splice(order.indexOf(entry.item) + 1, 0, copy); packSequence(entry.track, order); follow(before); } else entry.track.items.push(copy);
      clearDetachedCuts(entry.track); context.selectedId.value = copy.id;
    });
  }
  function setTransition(value: ClipTimelineItem['transitionIn'] | null) {
    const entry = selected.value; if (!entry || !canEditItem.value) return;
    commit(() => {
      const before = isMain(entry.track) ? copyTimeline(timeline.value) : null, result = applyTransition(entry.track, entry.item.id, value ?? null);
      if (!result.applied) toast.info(result.reason || 'Select two adjoining video clips.'); else if (before) follow(before);
      syncLegacy();
    });
  }
  function setAllTransitions(value: NonNullable<ClipTimelineItem['transitionIn']>) {
    commit(() => {
      const before = copyTimeline(timeline.value), result = applyTransitionToAll(timeline.value, value);
      if (!result.applied) toast.info(result.reason || 'No suitable cuts to update.');
      // Overlay tracks that took their own transitions keep the timing those gave them.
      else follow(before, true, undefined, new Set(timeline.value.tracks.slice(1).filter(track => track.items.some(item => item.startMs !== findItem(before, item.id)?.item.startMs)).map(track => track.id)));
      if (result.applied) toast.success(`Updated ${result.changed} ${result.changed === 1 ? 'cut' : 'cuts'}${result.skipped ? ` · ${result.skipped} skipped` : ''}.`);
      syncLegacy();
    });
  }
  function trackPatch(id: string, changes: Partial<ClipTimelineTrack>) { commit(() => { const track = timeline.value.tracks.find(item => item.id === id); if (track) Object.assign(track, changes); }); }

  return {
    timeline, duration, selected, canEditItem, itemCount, ...history,
    rawPatch, patch, nudge, setFormat, trimItem, trimToPlayhead, moveItem, split, remove, duplicate, setTransition, setAllTransitions, magnet, setMagnet,
    trackPatch, ...useClipInserts({ ...context, timeline: () => timeline.value, selected: () => selected.value, itemCount, commit }),
  };
}
