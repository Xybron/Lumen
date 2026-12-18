import { computed, type Ref } from 'vue';
import { toast } from 'vue-sonner';
import type { ClipTimeline, ClipTimelineItem } from '../../../shared/clips';
import type { Suggestion } from '@/components/clips/TranscriptSuggestions.vue';
import { captionItem } from '@/lib/clip-captions';
import { clipRoom, cutRanges, keepSource, pauseCut, pauseCuts, pauseSpan, stumbleCuts, textEdit, transcriptPassages, wordsCut, wordsSpan, type Derived, type TimeRange, type Transcript } from '@/lib/clip-text-edit';
import { captionLinks, selectionSummary, type TextSelection } from '@/lib/transcript-view';

interface Options {
  timeline: () => ClipTimeline | null;
  transcript: Transcript;
  sourceDuration: (item: ClipTimelineItem) => number;
  selection: Ref<TextSelection | null>;
  /** Runs one undoable change; true when it changed the project. */
  apply: (change: (timeline: ClipTimeline) => boolean) => boolean;
  at: () => number;
  seek: (ms: number) => void;
  pause: () => void;
}
const FULL = 'This project has as many clips as it can take. Join or delete some clips first.';
const seconds = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
const total = (ranges: readonly TimeRange[]) => ranges.reduce((sum, range) => sum + range.endMs - range.startMs, 0);

/**
 * Editing a recording by its words, for both editors: choose words, cut them
 * or put them back, and take out long pauses and stumbles. Every change is one
 * undo step, and the captions and other layers follow it.
 */
export function useTextEditing(options: Options) {
  const passages = computed(() => { const timeline = options.timeline(); return timeline ? transcriptPassages(timeline, options.transcript) : []; });
  const links = computed(() => { const timeline = options.timeline(); return captionLinks(passages.value, timeline ? captionItem(timeline) : null); });
  const summary = computed(() => selectionSummary(passages.value, options.selection.value));
  const settings = { sourceDuration: options.sourceDuration, transcript: options.transcript };
  function run(edit: (timeline: ClipTimeline) => Derived | null) {
    options.pause();
    if (options.apply(timeline => textEdit(timeline, edit, settings))) return true;
    const timeline = options.timeline();
    toast.error(timeline && !clipRoom(timeline) ? FULL : 'Keep at least a moment of the clip.');
    return false;
  }

  function pick(passage: string, index: number, extend: boolean) {
    const current = options.selection.value, word = passages.value.find(value => value.id === passage)?.words[index];
    if (!word) return;
    options.selection.value = extend && current?.passage === passage ? { passage, from: Math.min(current.from, index), to: Math.max(current.to, index) } : { passage, from: index, to: index };
    options.pause();
    if (word.atMs !== null) options.seek(word.atMs);
  }
  /** Cuts the words chosen, or puts them back when none of them is heard. */
  function toggle() {
    const value = summary.value, selection = options.selection.value, timeline = options.timeline();
    if (!value || !selection || !timeline) return;
    if (value.cut) {
      const span = wordsSpan(timeline, value.passage, selection.from, selection.to), key = value.words[0]!.key;
      if (!span || !run(edit => keepSource(edit, span))) return;
      options.selection.value = null;
      const back = passages.value.flatMap(passage => passage.words).find(word => word.key === key);
      if (back?.atMs != null) options.seek(back.atMs);
      return;
    }
    const range = wordsCut(timeline, value.passage, selection.from, selection.to);
    if (!range || !run(edit => cutRanges(edit, [range]))) return;
    options.selection.value = null;
    options.seek(range.startMs);
  }
  /** The Delete key: cuts the words chosen and never puts any back. */
  function cut() { if (summary.value && !summary.value.cut) toggle(); }
  /** Takes out one long pause, or puts a removed one back. */
  function togglePause(id: string, index: number) {
    const passage = passages.value.find(value => value.id === id), timeline = options.timeline(), pause = passage?.words[index]?.pause;
    if (!passage || !timeline || !pause) return;
    if (pause.removed) { const span = pauseSpan(timeline, passage, index); if (span) run(edit => keepSource(edit, span)); }
    else { const range = pauseCut(passage, index); if (range) run(edit => cutRanges(edit, [range])); }
  }

  const pauses = computed(() => pauseCuts(passages.value));
  function removePauses() {
    const timeline = options.timeline(), all = pauses.value.length; if (!timeline || !all) return;
    const cuts = pauseCuts(passages.value, clipRoom(timeline)), at = options.at();
    if (!cuts.length) { toast.error(FULL); return; }
    if (!run(edit => cutRanges(edit, cuts))) return;
    options.selection.value = null;
    options.seek(Math.max(0, at - total(cuts.filter(cut => cut.endMs <= at))));
    toast.success(cuts.length < all ? `Removed the ${cuts.length} longest of ${all} pauses. The project has no room for more clips.` : `Removed ${all} ${all === 1 ? 'pause' : 'pauses'} · ${seconds(total(cuts))} shorter`);
  }
  const stumbles = computed(() => { const timeline = options.timeline(); return timeline ? stumbleCuts(timeline, passages.value) : []; });
  function removeStumbles() {
    const timeline = options.timeline(); if (!timeline || !stumbles.value.length) return;
    const cuts = stumbles.value.slice(0, clipRoom(timeline)), at = options.at();
    if (!cuts.length) { toast.error(FULL); return; }
    if (!run(edit => cutRanges(edit, cuts))) return;
    options.selection.value = null;
    options.seek(Math.max(0, at - total(cuts.filter(cut => cut.endMs <= at))));
  }
  // Every cut inside a clip adds one, so a long project may only have room for its longest pauses.
  const fitting = computed(() => { const timeline = options.timeline(); return timeline ? pauseCuts(passages.value, clipRoom(timeline)) : []; });
  const pauseDetail = computed(() => fitting.value.length < pauses.value.length
    ? (fitting.value.length ? `Room for the ${fitting.value.length} longest · saves ${seconds(total(fitting.value))}` : 'No room for more clips')
    : `Saves ${seconds(total(pauses.value))}`);
  const suggestions = computed<Suggestion[]>(() => [
    ...(pauses.value.length ? [{ id: 'pauses', title: `${pauses.value.length} long ${pauses.value.length === 1 ? 'pause' : 'pauses'}`, detail: pauseDetail.value, action: 'Remove', run: removePauses, icon: 'pause' as const }] : []),
    ...(stumbles.value.length ? [{ id: 'stumbles', title: `${stumbles.value.length} ${stumbles.value.length === 1 ? 'stumble' : 'stumbles'}`, detail: 'Repeated words and fillers', action: 'Remove', run: removeStumbles, icon: 'stumble' as const }] : []),
  ]);
  return { passages, links, summary, pick, toggle, cut, togglePause, pauses, removePauses, stumbles, removeStumbles, suggestions };
}
