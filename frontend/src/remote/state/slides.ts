import { computed, type ComputedRef, type Ref } from 'vue';
import type { RemoteChannel, RemoteGroup, RemoteLive, RemoteSlide } from '../../../../shared/remote-control.js';
import { words } from '../words';
import { useAnswer } from './answers';
import { slideCue, type Cue } from './cues';
import type { Desk } from './desk';
import { pickFrom, type ChannelState, type Lists, type Row, type Soon } from './lists';
import { useSearch } from './search';

const say = words.slides;
/** Turns the slides of one list into what can be sent. A title that is their note's own, or on several of them, doesn't say which slide it is. */
function cuesOf<S extends RemoteSlide>(slides: S[], groupOf: (slide: S) => RemoteGroup | undefined): (slide: S) => Cue {
  const titles = slides.filter(slide => !slide.heading).map(({ title }) => title), twice = new Set(titles.filter((title, at) => titles.indexOf(title) !== at));
  return slide => { const group = groupOf(slide); return slideCue(slide, twice.has(slide.title) || !!group && group.count > 1 && group.title === slide.title); };
}

export interface SlideLists extends Lists {
  groups: ComputedRef<RemoteGroup[]>; group: ComputedRef<string | null>; title: ComputedRef<string>;
  show(group: string): void;
}
/** Notes and Slides: one note or presentation at a time, newest first in the list of them. */
export function useSlides({ client, answers, taps }: Desk, channel: ComputedRef<RemoteChannel>, state: ChannelState, seen: Ref<RemoteLive | null>, soon: Soon): SlideLists {
  const stamp = () => channel.value.list, about = () => ({ channel: channel.value.id });
  const all = useAnswer<'groups'>(client, answers, () => ({ ask: 'groups', ...about() }), stamp), groups = computed(() => all.value.value ?? []);
  const group = computed(() => [state.group, seen.value?.place?.group].find(id => id && groups.value.some(item => item.id === id)) ?? groups.value[0]?.id ?? null);
  const slidesOf = (id: () => string | null | undefined) => useAnswer<'slides'>(client, answers, () => { const at = id(); return at ? { ask: 'slides', ...about(), group: at } : null; }, stamp);
  const open = slidesOf(() => group.value), around = slidesOf(() => seen.value?.place?.group);
  const search = useSearch(client, answers, () => state.finding ? state.text : '', about, stamp);

  const row = (cue: Cue, more: { number?: number; tag?: string }): Row => ({ kind: 'cue', key: cue.key, cue, live: channel.value.live?.slide === cue.key, ...more });
  const rows = computed<Row[]>(() => {
    if (search.on.value) {
      const hits = search.found.value, groupOf = ({ group }: { group: string }) => groups.value.find(item => item.id === group);
      if (!hits) return [];
      const cue = cuesOf(hits.slides, groupOf);
      return [...hits.slides.filter(slide => !slide.heading).map(slide => row(cue(slide), { tag: groups.value.length > 1 ? groupOf(slide)?.title : undefined })), ...(hits.more ? [{ kind: 'words', key: 'more', text: say.many } as const] : [])];
    }
    const now = open.fresh.value ? open.value.value : null;
    if (!now) return [];
    const cue = cuesOf(now.slides, () => now.group);
    let number = 0;
    return [...now.slides.map((slide): Row => slide.heading ? { kind: 'words', key: slide.id, text: slide.title, heading: true } : row(cue(slide), { number: ++number })), ...(now.more ? [{ kind: 'words', key: 'more', text: say.first } as const] : [])];
  });
  /** Without a place nobody chose what is live, or it is a heading. Then this comes from the list that is open: its first slide, or the one after the heading. */
  const next = computed(() => {
    const { slide: id, place } = seen.value ?? {}, list = place ? around : open, now = list.value.value;
    if (!now || !list.fresh.value || !id) return undefined;
    const at = now.slides.findIndex(slide => slide.id === id), slide = now.slides.slice(at + 1).find(item => !item.heading);
    return place && at < 0 ? undefined : slide ? cuesOf(now.slides, () => now.group)(slide) : now.more ? undefined : null;
  });
  const shown = computed(() => search.on.value ? search : open);
  return {
    rows, next, pick: pickFrom(state, next, seen, () => state.group ? state.group !== seen.value?.place?.group : !seen.value?.place && !next.value), groups, group, title: computed(() => groups.value.find(item => item.id === group.value)?.title ?? ''),
    typing: search.busy, busy: computed(() => (shown.value.busy.value || all.busy.value) && !rows.value.length), problem: computed(() => all.problem.value || shown.value.problem.value),
    again() { if (all.problem.value) void all.again(); void shown.value.again(); },
    empty: computed(() => search.on.value ? say.none : say.empty), name: computed(() => search.on.value ? 'search' : `group ${group.value}`),
    /** Another one opens with its first slide ready, the one that is live with what comes next. */
    show(id) {
      state.group = id; state.hand = null;
      if (id === channel.value.live?.place?.group) return;
      void soon(answers.get({ ask: 'slides', ...about(), group: id }, stamp())).then(now => { const first = now.slides.find(slide => !slide.heading); if (state.group === id && first && !state.hand) state.hand = cuesOf(now.slides, () => now.group)(first); }, () => {});
    },
    /** Notes go back within one note, Slides through all of them. */
    first() { const place = channel.value.live?.place, notes = channel.value.area === 'notes'; return place ? place.at === 1 && (notes || groups.value[0]?.id === place.group) : notes; },
    sent() { if (!taps.value) Object.assign(state, { finding: false, text: '', group: null }); },
    follow() { if (state.group === seen.value?.place?.group) state.group = null; },
    find() { Object.assign(state, { finding: false, text: '', group: null, hand: null }); },
    choose: say.pick, end: say.end,
  };
}
