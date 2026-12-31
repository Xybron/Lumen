import type { RemoteAction, RemoteAnswers, RemoteArea, RemoteChannel, RemoteFailure, RemoteLive, RemoteQuestion, RemoteSections, RemoteSlide } from '../../../../shared/remote-control.js';
import { BOOKS, CHURCH, DECK, NOTES, SONGS, VERSIONS, scenesFor, verse } from './data';

type Sections = Partial<RemoteSections>;
type Item = Extract<RemoteAction, { do: 'show' }>['item'];
type Groups = { id: string; title: string; slides: RemoteSlide[] }[];
const DECKS: Record<string, Groups> = { sermon: NOTES, slides: DECK };
const JOHN = BOOKS[43].chapters.flatMap((verses, at) => Array.from({ length: verses }, (_, verse) => [at + 1, verse + 1]));
const talks = (slides: RemoteSlide[]) => slides.filter(slide => !slide.heading);

function liveOf(channel: string, item: Item): RemoteLive | null {
  if (item.kind === 'scripture') { const cue = verse(item.versionId, item.book, item.chapter, item.verse, item.endVerse); return { key: JSON.stringify(item), title: cue.title, reference: cue.title, text: cue.text, selection: item }; }
  if (item.kind === 'lyrics') {
    const song = SONGS.find(({ id }) => id === item.songId), section = song?.sections.find(({ id }) => id === item.sectionId);
    return song && section ? { key: `${song.id}:${section.id}`, title: song.title, reference: section.label, text: section.text, selection: item } : null;
  }
  for (const group of DECKS[channel] ?? []) {
    const all = talks(group.slides), at = all.findIndex(slide => slide.id === item.id);
    if (at >= 0) return { key: item.id, title: all[at].title, reference: '', text: all[at].text, slide: item.id, place: { group: group.id, title: group.title, at: at + 1, of: all.length } };
  }
  return null;
}

/** As much of a station as the screens can tell from the outside. `put` hands a changed section to the phone. */
export function createStation(sections: () => Sections, put: <N extends keyof RemoteSections>(name: N, value: RemoteSections[N]) => void) {
  let runs = 0;
  const shows: Record<string, string> = {}, channel = (id: string) => sections()[`channel:${id}`];
  const change = (id: string, to: Partial<RemoteChannel>) => put(`channel:${id}`, { ...channel(id)!, ...to });
  function program(scene: string) {
    const name = sections().scenes!.find(({ id }) => id === scene)!.name;
    put('program', { sceneId: scene, name, run: `run ${++runs}` });
    for (const at of Object.values(shows)) if (channel(at) && channel(at)!.onProgram !== (shows[scene] === at)) change(at, { onProgram: shows[scene] === at });
  }
  const base = (id: string, name: string, kind: string, area: RemoteArea, order: number, more: Partial<RemoteChannel> = {}): RemoteChannel =>
    ({ id, name, kind, area, order, live: null, hidden: false, onProgram: false, hasScene: true, list: 'list 1', ...more });

  return {
    program,
    show(id: string, item: Item) { change(id, { live: liveOf(id, item), hidden: false, ...(item.kind === 'scripture' && { versionId: item.versionId }) }); },
    start(areas: RemoteArea[], scenes = 7): Sections {
      const list = scenesFor(scenes);
      for (const { id, channel } of list) if (channel) shows[id] = channel;
      return {
        link: { name: 'Sunday team', station: CHURCH.name, logo: CHURCH.logo, areas, endsAt: null }, ready: { ok: true }, engine: { state: 'on', recording: false, streaming: true, rest: null },
        program: { sceneId: 'preacher', name: 'Preacher', run: 'run 0' }, scenes: list.map(({ look, channel, ...scene }) => { void look; void channel; return scene; }),
        audio: { source: 'desk', name: 'Sound desk', volume: .8, muted: false, masterMuted: false, status: 'ready' },
        'channel:bible': base('bible', 'Scripture', 'scripture', 'scripture', 0, { versionId: 'KJV', live: liveOf('bible', { kind: 'scripture', versionId: 'KJV', book: 43, chapter: 3, verse: 16 }) }),
        'channel:songs': base('songs', 'Lyrics', 'lyrics', 'lyrics', 1, { setlist: SONGS.slice(0, 4).map(({ id, title }) => ({ id, title })) }),
        'channel:sermon': base('sermon', 'Notes', 'notes', 'notes', 2, { live: liveOf('sermon', { kind: 'slide', id: 'faith-2' }) }),
        'channel:slides': base('slides', 'Slides', 'presentation', 'slides', 3),
      };
    },
    /** Someone else who has what this needs. Putting a channel on Program needs Scenes besides its own area. */
    held(action: RemoteAction): { by: string; area: RemoteArea } | null {
      const needs: RemoteArea[] = [...('channel' in action ? [channel(action.channel)!.area] : []), ...(action.do === 'audio' ? ['audio' as const] : action.do === 'take' || action.do === 'program' || action.do === 'workflow' ? ['scenes' as const] : [])];
      for (const area of needs) { const hold = sections()[`hold:${area}`]; if (hold && hold.phone !== 'me') return { by: hold.name, area }; }
      return null;
    },
    run(action: RemoteAction): RemoteFailure | null {
      switch (action.do) {
        case 'take': if (action.saw !== sections().program!.run) return 'changed'; if (!sections().scenes!.some(({ id }) => id === action.scene)) return 'gone'; program(action.scene); return null;
        case 'program': { const scene = Object.keys(shows).find(id => shows[id] === action.channel); if (!scene) return 'gone'; program(scene); return null; }
        case 'show': { const live = liveOf(action.channel, action.item); if (!live) return 'gone'; this.show(action.channel, action.item); return null; }
        case 'step': {
          const live = channel(action.channel)?.live, item = live?.selection;
          if (live?.key !== action.from) return 'changed';
          if (item?.kind === 'scripture') { if (item.verse === 1) return 'gone'; this.show(action.channel, { kind: 'scripture', versionId: item.versionId, book: item.book, chapter: item.chapter, verse: item.verse - 1 }); return null; }
          const list = item ? SONGS.find(({ id }) => id === item.songId)!.sections.map(({ id }) => ({ kind: 'lyrics' as const, songId: item.songId, sectionId: id })) : talks(DECKS[action.channel].flatMap(({ slides }) => slides)).map(({ id }) => ({ kind: 'slide' as const, id }));
          const at = list.findIndex(one => one.kind === 'slide' ? one.id === live.slide : one.sectionId === (item as { sectionId: string }).sectionId);
          if (at < 1) return 'gone';
          this.show(action.channel, list[at - 1]); return null;
        }
        case 'hide': change(action.channel, { hidden: action.hidden }); return null;
        case 'audio': put('audio', { ...sections().audio!, ...('muted' in action ? { muted: action.muted } : { volume: action.volume }) }); return null;
        case 'workflow': {
          const flow = sections().workflow;
          if (flow?.run !== action.run || flow.state === 'done') return 'gone';
          if (flow.step !== action.step) return 'changed';
          program('welcome'); put('workflow', { ...flow, step: flow.step + 1, state: 'done', now: 'Welcome', next: [], at: null }); return null;
        }
        case 'hold': return null;
      }
    },
    answer(question: RemoteQuestion): RemoteAnswers[RemoteQuestion['ask']] {
      const nothing = { cues: [], choices: [], songs: [], slides: [], more: false };
      switch (question.ask) {
        case 'versions': return VERSIONS;
        case 'chapter': {
          const { versionId, book, chapter } = question, all = BOOKS[book].chapters;
          return { title: `${BOOKS[book].name} ${chapter}`, cues: Array.from({ length: all[chapter - 1] }, (_, at) => verse(versionId, book, chapter, at + 1)), before: chapter > 1 ? { book, chapter: chapter - 1 } : null, after: chapter < all.length ? { book, chapter: chapter + 1 } : null };
        }
        case 'recent': return [verse('KJV', 43, 3, 16), verse('KJV', 9, 3, 1, 4), verse('TWI', 43, 1, 1)];
        case 'pinned': return [verse('KJV', 9, 3, 9, 10)];
        case 'song': { const { id, title, sections: parts } = SONGS.find(song => song.id === question.song)!; return { id, title, sections: parts }; }
        case 'groups': return !channel(question.channel)!.list ? [] : DECKS[question.channel].map(({ id, title, slides }) => ({ id, title, count: talks(slides).length }));
        case 'slides': { const { id, title, slides } = DECKS[question.channel].find(group => group.id === question.group)!; return { group: { id, title, count: talks(slides).length }, slides, more: false }; }
        case 'search': {
          const text = question.text.toLowerCase(), version = question.versionId ?? 'KJV', range = /^john (\d+):(\d+)(?:-(\d+))?$/.exec(text);
          if (question.channel === 'songs') return { ...nothing, songs: SONGS.filter(song => JSON.stringify(song).toLowerCase().includes(text)).map(({ id, title, sections: parts }) => ({ id, title, line: parts[0].text.split('\n')[0] })) };
          if (DECKS[question.channel]) return { ...nothing, slides: DECKS[question.channel].flatMap(({ id, slides }) => talks(slides).filter(slide => `${slide.title} ${slide.text}`.toLowerCase().includes(text)).map(slide => ({ ...slide, group: id }))) };
          if (text === 'sam' || text === 'jn') return { ...nothing, choices: [{ label: '1 Samuel', text: '1 Samuel 3' }, { label: '2 Samuel', text: '2 Samuel 3' }, { label: 'John', text: 'John 3:16' }] };
          if (range) { const [from, to] = [Number(range[2]), Number(range[3] ?? range[2])], one = Array.from({ length: to - from + 1 }, (_, at) => verse(version, 43, Number(range[1]), from + at)); return { ...nothing, cues: to > from ? [verse(version, 43, Number(range[1]), from, to), ...one] : one }; }
          return text === 'zzz' ? nothing : { ...nothing, more: text === 'the', cues: JOHN.slice(0, text === 'the' ? 200 : 36).map(([chapter, at]) => verse(version, 43, chapter, at)) };
        }
      }
    },
  };
}
export type Station = ReturnType<typeof createStation>;
