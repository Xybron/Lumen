import { computed, onScopeDispose, ref, watch } from 'vue';
import { toast } from 'vue-sonner';
import type { ClipFormat, ClipTimeline } from '../../../shared/clips';
import type { Suggestion } from '@/components/clips/TranscriptSuggestions.vue';
import { clipsApi } from '@/lib/clips';
import { mediaDuration } from '@/lib/media-library';
import { addScriptureCard, hasCard, placeQuotes, removeScriptureCard, scriptureCards, type PlacedQuote } from '@/lib/clip-scripture';

interface Options {
  timeline: () => ClipTimeline | null;
  /** Recordings on the main track whose transcripts are ready. */
  recordings: () => readonly string[];
  format: () => ClipFormat;
  apply: (change: (timeline: ClipTimeline) => boolean) => boolean;
  select: (id: string) => void;
  seek: (ms: number) => void;
}

/**
 * Verse cards: the station finds where the speech quotes the Bible, and each
 * quote the cut plays is offered as a card to add in one click.
 */
export function useScriptureCards(options: Options) {
  const quotes = ref(new Map<string, PlacedQuote['quote'][]>()), asked = new Set<string>();
  let alive = true;
  watch(() => options.recordings().join('\n'), () => {
    for (const id of options.recordings()) {
      if (asked.has(id)) continue;
      asked.add(id);
      // Suggestions are extras: when the search fails there is simply nothing to suggest.
      clipsApi.scripture(id).then(result => { if (alive) quotes.value = new Map(quotes.value).set(id, result.quotes.map(quote => ({ ...quote, recordingId: id }))); }, () => { asked.delete(id); });
    }
  }, { immediate: true });
  onScopeDispose(() => { alive = false; });

  const placed = computed(() => { const timeline = options.timeline(); return timeline ? placeQuotes(timeline, [...quotes.value.values()].flat()) : []; });
  const pending = computed(() => { const timeline = options.timeline(); return timeline ? placed.value.filter(value => !hasCard(timeline, value)) : []; });
  const cards = computed(() => { const timeline = options.timeline(); return timeline ? scriptureCards(timeline) : []; });
  function add(value: PlacedQuote) {
    let id: string | null = null;
    if (!options.apply(timeline => !!(id = addScriptureCard(timeline, value, options.format()))) || !id) { toast.error('This project has no room for another card. Join or delete some clips first.'); return; }
    options.seek(value.startMs + 300); options.select(id);
  }
  const remove = (id: string) => options.apply(timeline => removeScriptureCard(timeline, id));
  const suggestions = computed<Suggestion[]>(() => pending.value.map(value => ({
    id: `verse:${value.quote.id}`, title: value.quote.reference, detail: `Quoted at ${mediaDuration(value.startMs)}`, action: 'Add', icon: 'verse', run: () => add(value),
  })));
  return { cards, pending, suggestions, add, remove };
}
