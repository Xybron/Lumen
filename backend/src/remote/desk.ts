import { isDeepStrictEqual } from 'node:util';
import { REMOTE_AREAS } from '../../../shared/remote-control.js';
import type { RemoteAction, RemoteAnswers, RemoteEngine, RemoteQuestion, RemoteWorkflow } from '../../../shared/remote-control.js';
import type { createProduction } from '../production.js';
import { ProductionError } from '../production-store.js';
import type { Content } from '../schema.js';
import type { createWorkflows } from '../workflows.js';
import type { createWorship } from '../worship.js';
import type { RelayHandle } from '../ws.js';
import { perform, type ActionDesk } from './actions.js';
import { stationClock } from './clock.js';
import { decksOf, digest, type Deck } from './decks.js';
import { guard } from './guard.js';
import { Holds } from './holds.js';
import { programRun, shownCue, shownSlide } from './live.js';
import { createAnswers } from './questions.js';
import { Refused } from './refused.js';
import { audioSection, channelSection, engineSection, programSection, scenesSection, Sections, workflowSection } from './sections.js';
import { Targets } from './targets.js';
import type { RemoteDesk, RemoteDone, RemoteVisitor } from './types.js';

export interface RemoteDeskOptions {
  production: Awaited<ReturnType<typeof createProduction>>['remote'];
  worship: Pick<Awaited<ReturnType<typeof createWorship>>, 'library' | 'mobile'>;
  relay: Pick<RelayHandle, 'getChannelSnapshot' | 'injectRemote' | 'onChannelState'>;
  /** Missing while the saved workflows can't be opened. */
  workflows?: Pick<Awaited<ReturnType<typeof createWorkflows>>, 'run' | 'command' | 'subscribe'>;
  /** The content file. The same object while it hasn't changed. */
  content(): Promise<Content>;
  /** Pictures that rest because the computer can't keep up, and a way to hear when that changes. */
  rest(): RemoteEngine['rest'];
  onrest(listener: () => void): () => void;
  assertProduction(): void;
  clock?(): number;
}

const LOOK_MS = 1000, EDITING_MS = 10_000, WARM_MS = 3000;

/** What phones see and do. Awake only while someone looks at a phone. */
export function createRemoteDesk(options: RemoteDeskOptions): RemoteDesk {
  const { production, relay, worship: { library } } = options, clock = options.clock ?? stationClock;
  const sections = new Sections(), holds = new Holds(clock), targets = new Targets(clock);
  /** Shared with everyone the store tells, so it is only read. */
  let state = production.get(), content: Content | null = null, decks = new Map<string, Deck>(), songs = '';
  let awake: (() => void) | null = null, closed = false, reading: Promise<void> | null = null;
  /** When each scene was last changed in Studio. */
  const edited = new Map<string, number>();

  const songTitle = library.db.prepare('SELECT title FROM songs WHERE id=?').pluck();
  const shown = (deck: Deck) => deck.area === 'scripture' || deck.area === 'lyrics' ? shownCue(library.workspace(deck.id)) : shownSlide(deck, relay.getChannelSnapshot?.(deck.id) ?? null);
  function ofLibrary({ id, area }: Deck) {
    if (area !== 'scripture' && area !== 'lyrics') return null;
    const { versionId, setlist } = library.workspace(id);
    return area === 'scripture' ? { list: '', versionId }
      : { list: digest(`${songs} ${setlist}`), setlist: setlist.flatMap(song => { const title = songTitle.get(song) as string | undefined; return title === undefined ? [] : [{ id: song, title }]; }) };
  }

  const engine = () => { sections.put('engine', null, () => engineSection(production.status(), options.rest())); sections.put('audio', 'audio', () => audioSection(state, production.status())); };
  const scenes = () => sections.put('scenes', 'scenes', () => scenesSection(state, edited));
  const held = () => { for (const area of REMOTE_AREAS) sections.put(`hold:${area}`, area, () => holds.holder(area)); };
  const workflow = () => {
    const run = options.workflows?.run(), before = sections.all.get('workflow')?.d as RemoteWorkflow | undefined;
    if (run) sections.put('workflow', 'scenes', () => workflowSection(run, state.outputs, clock() - Date.now(), before)); else sections.drop('workflow');
  };
  const channel = (deck: Deck) => sections.put(`channel:${deck.id}`, deck.area, () => {
    const now = shown(deck);
    targets.shows(`channel:${deck.id}`, now.live?.key ?? ''); targets.shows(`hidden:${deck.id}`, `${now.hidden}`);
    return channelSection(deck, now, state, ofLibrary(deck));
  });
  /** Songs have no event, so this asks. */
  const songList = guard('the song list', () => {
    const stamp = library.songsStamp();
    if (stamp === songs) return;
    songs = stamp; for (const deck of decks.values()) if (deck.area === 'lyrics') channel(deck);
  });
  const channels = () => {
    for (const name of [...sections.all.keys()]) if (name.startsWith('channel:') && !decks.has(name.slice(8))) sections.drop(name);
    for (const deck of decks.values()) channel(deck);
  };
  /** Studio changed, or Program did. */
  function studio(next: typeof state) {
    const before = new Map(state.scenes.map(scene => [scene.id, scene]));
    if (next !== state) for (const scene of next.scenes) if (!isDeepStrictEqual(scene, before.get(scene.id))) edited.set(scene.id, clock());
    state = next; targets.shows('scenes', programRun(state));
    const main = state.sources.find(source => source.id === state.mainAudioSourceId)?.audio;
    targets.shows('audio:muted', `${main?.muted}`); targets.shows('audio:volume', `${main?.volume}`);
    sections.put('program', null, () => programSection(state)); scenes(); engine(); channels();
  }

  /** Costs one look at the file while it is the same. While it is missing or half written, the last good one counts. */
  function fresh(): Promise<void> {
    return reading ??= options.content().then(next => {
      if (next === content) return;
      content = next; decks = decksOf(next);
      if (awake) channels();
    }, () => {}).finally(() => { reading = null; });
  }
  const reread = guard('the content file', fresh);

  function wake() {
    if (awake || closed) return;
    const stops = [
      production.subscribe(studio),
      relay.onChannelState?.(guard('what is live', async id => {
        const known = decks.get(id);
        // A slide that was made just now is in the file already. Without this it would first look like nothing.
        // What was live before may be back by then, so that it changed counts at once.
        if (!known || !shown(known).live) { targets.shows(`channel:${id}`, ''); await fresh(); }
        const deck = decks.get(id);
        if (deck && awake) channel(deck);
      })),
      options.onrest(guard('resting pictures', engine)),
      options.workflows?.subscribe(guard('the workflow', workflow)),
    ];
    const timer = setInterval(guard('the look at the station', () => {
      if (!holds.watched) return sleep();
      for (const [scene, at] of edited) if (clock() - at >= EDITING_MS) edited.delete(scene);
      engine(); scenes(); held(); reread(); songList();
    }), LOOK_MS);
    timer.unref();
    awake = () => { clearInterval(timer); for (const stop of stops) stop?.(); };
    state = production.get(); songList(); studio(state); workflow(); held(); reread();
  }
  /** From here changes go unseen, so nothing counts as a phone's own last result any more. */
  function sleep() { awake?.(); awake = null; targets.forget(); edited.clear(); }

  const paused = () => { try { options.assertProduction(); return false; } catch { return true; } };
  function refusal(error: unknown): RemoteDone {
    if (!(error instanceof Refused || error instanceof ProductionError)) console.error('[remote] an action:', error);
    // The store asks about the plan by itself, before it asks the desk.
    const { why, message, held } = error instanceof Refused ? error : paused() ? new Refused('paused') : new Refused('error', error instanceof ProductionError ? error.message : undefined);
    return { ok: false, why, message, ...(held && { by: held.by.name, area: held.area }) };
  }
  const context: ActionDesk = { options, clock, holds, targets, fresh, deck: id => decks.get(id), shown, held };
  async function act(visitor: RemoteVisitor, action: RemoteAction, at: number): Promise<RemoteDone> {
    try {
      if (closed) throw new Refused('error');
      wake(); await perform(context, visitor, action, at);
      return { ok: true };
    } catch (error) { return refusal(error); }
  }

  const answer = createAnswers(library, async id => { await fresh(); return decks.get(id); });
  // The first lyrics search of a run makes its index, which takes a moment. Nobody waits for it now.
  const warm = setTimeout(guard('the song index', () => { library.searchSongs('zzzzqq'); }), WARM_MS); warm.unref();
  reread();
  const now = () => awake ? state : production.get();

  return {
    sections() { wake(); return sections.all; },
    subscribe: listener => sections.subscribe(listener),
    act,
    ask: <K extends RemoteQuestion['ask']>(visitor: RemoteVisitor, question: Extract<RemoteQuestion, { ask: K }>) => answer(visitor, question) as Promise<RemoteAnswers[K]>,
    look(phone, view) { holds.look(phone, view); if (holds.watched) wake(); },
    holding: phone => holds.holding(phone),
    async available() {
      await fresh();
      const { scenes, sources, mainAudioSourceId } = now(), areas = new Set([...decks.values()].map(deck => deck.area));
      return REMOTE_AREAS.filter(area => area === 'scenes' ? scenes.length > 0 : area === 'audio' ? sources.some(source => source.id === mainAudioSourceId) : areas.has(area));
    },
    level() {
      const { state: engine, levels } = production.status(), main = now().mainAudioSourceId;
      return engine === 'running' && main ? Math.min(1, Math.max(0, levels[main] ?? levels.master ?? 0)) : null;
    },
    close() { closed = true; clearTimeout(warm); sleep(); },
  };
}
