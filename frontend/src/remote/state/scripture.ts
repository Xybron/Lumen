import { computed, type ComputedRef, type Ref } from 'vue';
import type { RemoteChannel, RemoteCue, RemoteLive } from '../../../../shared/remote-control.js';
import { words } from '../words';
import { useAnswer } from './answers';
import { keyOf, overlap, passage, shortTitle, stretch, verseAfter, verseCue, within, type Cue, type CueItem } from './cues';
import type { Desk } from './desk';
import { pickFrom, type ChannelState, type Lists, type Place, type Row, type Soon, type VerseList } from './lists';
import { useSearch } from './search';

const say = words.scripture;
const placeOf = (item: CueItem | null | undefined): Place | null => item?.kind === 'scripture' ? { book: item.book, chapter: item.chapter } : null;
const verseOf = (cue: RemoteCue) => cue.selection.kind === 'scripture' ? cue.selection.verse : 0;

export interface ScriptureLists extends Lists {
  version: ComputedRef<string | null>; list: ComputedRef<VerseList>;
  show(list: VerseList): void; translate(id: string): void;
  /** The picked passage with one verse more or less. */
  longer: ComputedRef<Cue | null>; shorter: ComputedRef<Cue | null>; change(to: Cue): void;
}
export function useScripture({ client, answers, taps }: Desk, channel: ComputedRef<RemoteChannel>, state: ChannelState, seen: Ref<RemoteLive | null>, soon: Soon): ScriptureLists {
  /** Looking at another translation changes nothing. Sending from it does, for everyone. */
  const version = computed(() => state.version ?? channel.value.versionId ?? null), live = computed(() => placeOf(seen.value?.selection));
  const list = computed<VerseList>(() => state.view ?? (state.chapter || live.value ? 'chapter' : 'recent'));
  const chapterAt = (place: () => Place | null) => useAnswer<'chapter'>(client, answers, () => { const at = place(); return at && version.value ? { ask: 'chapter', channel: channel.value.id, versionId: version.value, ...at } : null; });
  const open = chapterAt(() => state.chapter ?? live.value), around = chapterAt(() => live.value);
  const next = computed(() => {
    const item = seen.value?.selection, now = around.value.value;
    if (!item || !now || !around.fresh.value) return undefined;
    const cue = verseAfter(now.cues, item);
    return cue && verseCue(cue);
  });
  const pick = pickFrom(state, next, seen), picked = chapterAt(() => placeOf(pick.value?.item));
  const recent = useAnswer<'recent'>(client, answers, () => list.value === 'recent' ? { ask: 'recent', channel: channel.value.id } : null, () => seen.value?.key ?? '');
  const pinned = useAnswer<'pinned'>(client, answers, () => list.value === 'pinned' ? { ask: 'pinned', channel: channel.value.id } : null, () => String(state.opened));
  const search = useSearch(client, answers, () => state.text, () => ({ channel: channel.value.id, ...(version.value && { versionId: version.value }) }));

  /** Single verses. A picked passage that is none of them takes the place of its first one, and the others fold into it. */
  function verses(cues: RemoteCue[]): Row[] {
    const chosen = pick.value, item = chosen?.item.kind === 'scripture' ? chosen.item : null, onAir = channel.value.live?.selection ?? null;
    const inside = item && !cues.some(cue => keyOf(cue.selection) === chosen!.key) ? cues.filter(cue => overlap(cue.selection, item)) : [], start = inside.find(cue => verseOf(cue) <= item!.verse);
    return cues.filter(cue => !start || cue === start || !inside.includes(cue)).map(cue => ({ kind: 'cue', key: keyOf(cue.selection), cue: cue === start ? chosen! : verseCue(cue), live: !!onAir && within(cue === start ? chosen!.item : cue.selection, onAir) }));
  }
  /** Whole passages, as they were sent or pinned. */
  const passages = (cues: RemoteCue[]) => cues.map((item): Row => {
    const cue = verseCue(item), other = item.selection.kind === 'scripture' && item.selection.versionId !== version.value ? item.selection.versionId : undefined, onAir = channel.value.live?.selection;
    return { kind: 'cue', key: cue.key, cue, live: !!onAir && within(cue.item, onAir), tag: other };
  });
  const found = computed<Row[]>(() => {
    const hits = search.found.value;
    if (!hits) return [];
    if (hits.choices.length) return [{ kind: 'words', key: 'which', text: say.which, heading: true }, ...hits.choices.map((choice): Row => ({ kind: 'open', key: `book ${choice.text}`, title: choice.label, icon: 'after', open() { state.text = choice.text; } }))];
    return [...verses(hits.cues), ...(hits.more ? [{ kind: 'words', key: 'more', text: say.many } as const] : [])];
  });
  const chapter = computed<Row[]>(() => {
    const now = open.value.value;
    if (!now) return [];
    const to = (place: Place, icon: 'before' | 'after'): Row => {
      // The station names this chapter, so another one of the same book can be named too.
      const same = placeOf(now.cues[0]?.selection)?.book === place.book;
      return { kind: 'open', key: icon, title: same ? shortTitle(now.title.replace(/\d+$/, String(place.chapter))) : say[icon], ...(same && { text: say[icon] }), icon, open() { state.chapter = place; } };
    };
    return [...(now.before ? [to(now.before, 'before')] : []), ...verses(now.cues), ...(now.after ? [to(now.after, 'after')] : [])];
  });
  const shown = computed(() => search.on.value ? search : { chapter: open, recent, pinned }[list.value]);
  const rows = computed(() => search.on.value ? found.value : list.value === 'chapter' ? chapter.value : passages((list.value === 'recent' ? recent : pinned).value.value ?? []));
  const reach = (by: 1 | -1) => computed(() => { const item = pick.value?.item, now = picked.value.value; return item && now && picked.fresh.value ? stretch(now.cues, item, by) : null; });
  return {
    rows, next, pick, version, list, longer: reach(1), shorter: reach(-1),
    typing: search.busy, busy: computed(() => shown.value.busy.value && !rows.value.length), problem: computed(() => shown.value.problem.value), again: () => void shown.value.again(),
    empty: computed(() => search.on.value ? say.none : list.value === 'pinned' ? say.noPinned : list.value === 'recent' && (state.view || seen.value) ? say.noRecent : say.start),
    name: computed(() => search.on.value ? 'search' : list.value === 'chapter' ? `chapter ${JSON.stringify(state.chapter ?? live.value)}` : list.value),
    /** Clearing the search shows the verses around what was picked in it. */
    chosen(cue) { if (list.value !== 'chapter' || search.on.value) state.chapter = placeOf(cue.item); },
    sent() { if (!taps.value) Object.assign(state, { text: '', view: null, chapter: null, version: null }); },
    follow() { const at = state.chapter; if (at && at.book === live.value?.book && at.chapter === live.value.chapter) state.chapter = null; },
    find() { Object.assign(state, { text: '', view: null, chapter: null }); },
    show(list) { state.view = list; state.chapter = null; state.opened++; },
    change(to) { state.hand = to; if (!search.on.value && list.value !== 'chapter') Object.assign(state, { view: 'chapter', chapter: placeOf(to.item) }); },
    translate(id) {
      const item = state.hand?.item, place = placeOf(item);
      state.version = id === channel.value.versionId ? null : id; state.hand = null;
      if (!place || item?.kind !== 'scripture') return;
      // The same verses, in the words of the new translation.
      void soon(answers.get({ ask: 'chapter', channel: channel.value.id, versionId: id, ...place })).then(now => {
        const cues = now.cues.filter(cue => overlap(cue.selection, { ...item, versionId: id }));
        if (cues.length && version.value === id && !state.hand) state.hand = passage(cues);
      }, () => {});
    },
    first: () => false, choose: say.pick, end: say.end, // Back from verse 1 goes to the chapter before.
  };
}
