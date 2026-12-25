import { computed, type ComputedRef, type Ref } from 'vue';
import type { RemoteAnswers, RemoteChannel, RemoteLive } from '../../../../shared/remote-control.js';
import { words } from '../words';
import { useAnswer } from './answers';
import { keyOf, type Cue } from './cues';
import type { Desk } from './desk';
import { pickFrom, type ChannelState, type Lists, type Row, type Soon } from './lists';
import { useSearch } from './search';

type Song = RemoteAnswers['song'];
const say = words.lyrics;
function part(song: Song, at: number): Cue | null {
  const section = song.sections[at], item = section && { kind: 'lyrics' as const, songId: song.id, sectionId: section.id };
  const name = section?.label || section?.text.split('\n')[0] || '';
  return item ? { key: keyOf(item), title: name, name, text: section.text, item } : null;
}

export interface LyricsLists extends Lists { title: ComputedRef<string>; back(): void }
export function useLyrics({ client, answers }: Desk, channel: ComputedRef<RemoteChannel>, state: ChannelState, seen: Ref<RemoteLive | null>, soon: Soon): LyricsLists {
  const stamp = () => channel.value.list, setlist = computed(() => channel.value.setlist ?? []);
  const songOf = (live: RemoteLive | null) => live?.selection?.kind === 'lyrics' ? live.selection.songId : null;
  const songAt = (id: () => string | null) => useAnswer<'song'>(client, answers, () => { const song = id(); return song ? { ask: 'song', channel: channel.value.id, song } : null; }, stamp);
  const open = songAt(() => state.song), around = songAt(() => songOf(seen.value));
  const search = useSearch(client, answers, () => state.text, () => ({ channel: channel.value.id }), stamp);

  /** Opens with its first part ready to send, or, for the song that is live, with what comes next. */
  function show(id: string) {
    state.song = id;
    if (id === songOf(channel.value.live)) { state.hand = null; return; }
    void soon(answers.get({ ask: 'song', channel: channel.value.id, song: id }, stamp())).then(song => { if (state.song === id) state.hand = part(song, 0); }, () => { if (state.song === id) state.hand = null; });
  }
  const row = (song: { id: string; title: string }, more: { text?: string } = {}): Row => ({ kind: 'open', key: song.id, title: song.title, live: song.id === songOf(channel.value.live), icon: 'after', ...more, open: () => show(song.id) });
  const rows = computed<Row[]>(() => {
    const song = open.fresh.value ? open.value.value : null;
    if (state.song) {
      const after = setlist.value[setlist.value.findIndex(item => item.id === state.song) + 1], onAir = channel.value.live?.selection;
      return [...(song?.sections ?? []).map((_, at): Row => { const cue = part(song!, at)!; return { kind: 'cue', key: cue.key, cue, whole: true, live: !!onAir && keyOf(onAir) === cue.key }; }),
        ...(song && after && setlist.value.some(item => item.id === state.song) ? [{ ...row(after), key: `next ${after.id}`, title: say.next(after.title), live: false } as Row] : [])];
    }
    if (!search.on.value) return setlist.value.map(item => row(item));
    const hits = search.found.value;
    return hits ? [...hits.songs.map(hit => row(hit, { text: hit.line })), ...(hits.more ? [{ kind: 'words', key: 'more', text: say.many } as const] : [])] : [];
  });
  const next = computed(() => {
    const song = around.value.value, item = seen.value?.selection;
    if (!song || !around.fresh.value || item?.kind !== 'lyrics') return undefined;
    const at = song.sections.findIndex(section => section.id === item.sectionId);
    return at < 0 ? undefined : part(song, at + 1);
  });
  const shown = computed(() => state.song ? open : search);
  return {
    rows, next, pick: pickFrom(state, next, seen, () => !!state.song && state.song !== songOf(seen.value)), title: computed(() => open.fresh.value ? open.value.value!.title : setlist.value.find(item => item.id === state.song)?.title ?? ''),
    typing: search.busy, busy: computed(() => (!!state.song || search.on.value) && shown.value.busy.value && !rows.value.length),
    problem: computed(() => state.song || search.on.value ? shown.value.problem.value : ''), again: () => void shown.value.again(),
    empty: computed(() => state.song ? say.noParts : search.on.value ? say.none : say.empty),
    name: computed(() => state.song ? `song ${state.song}` : search.on.value ? 'search' : 'setlist'),
    first() { const item = channel.value.live?.selection, song = around.value.value; return item?.kind === 'lyrics' && song?.id === item.songId && song.sections[0]?.id === item.sectionId; },
    sent() {},
    follow() { if (state.song && state.song === songOf(seen.value)) state.song = songOf(channel.value.live) ?? state.song; },
    find() { const song = songOf(channel.value.live); if (song) show(song); },
    /** What was ready in a song that is closed again would be out of sight. */
    back() { state.song = null; state.hand = null; },
    get choose() { return state.song ? say.part : say.pick; }, end: say.end,
  };
}
