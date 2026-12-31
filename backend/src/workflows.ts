import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { readSession, requireSession, userCan } from './auth.js';
import { hasSlides, sendSlide, showingAt } from './automation.js';
import { ProductionError, type ProductionStore } from './production-store.js';
import { slideTitle } from './remote/decks.js';
import type { Content } from './schema.js';
import { WorkflowLibrary } from './workflow-library.js';
import { WorkflowRunner, type RunnerDependencies } from './workflow-runner.js';
import { WorkflowCommandSchema, WorkflowInputSchema } from './workflow-schema.js';
import type { RelayHandle } from './ws.js';
import { FOLLOW_PROGRAM, timerRunId } from '../../shared/timers.js';
import { endingVideo, sceneVideos, slideVideos } from '../../shared/workflow-videos.js';
import { canStart, onceRunId, PROGRAM } from '../../shared/workflows.js';
import type { ShowCard, WorkflowCard, WorkflowCommand, WorkflowFlow, WorkflowNews } from '../../shared/workflows.js';

export interface WorkflowOptions {
  directory: string; content(): Promise<Content>; production: ProductionStore; relay: RelayHandle;
  /** What the engine says about videos that play once. */
  videos: RunnerDependencies['videos']; onVideos(listener: () => void): () => void;
  prepareProgram(req?: Request): Promise<void>; programReady(): boolean;
}
export async function createWorkflows(options: WorkflowOptions) {
  const { production, relay } = options, epoch = randomUUID();
  let revision = 0, music = 0, state = production.get();
  const at = (place: string) => showingAt(state, place === PROGRAM ? null : place);

  async function slideOf({ channelId, itemId }: { channelId: string; itemId: string }) {
    const { channels, playlists } = await options.content(), channel = channels.find(channel => channel.id === channelId);
    const items = playlists.find(playlist => playlist.id === channel?.playlistId)?.items ?? [];
    return { channel, items, index: items.findIndex(item => item.id === itemId && item.type !== 'section') };
  }
  /** A presentation in a scene counts with the slide it is on, as long as it stays there until someone moves it. */
  async function ending({ shows }: ShowCard) {
    if (shows.type === 'slide') { const { items, index } = await slideOf(shows); return endingVideo(slideVideos(items[index])); }
    const { channels, playlists } = await options.content();
    const slideOn = (channelId: string | undefined) => {
      const channel = channels.find(({ id }) => id === channelId), now = channel && relay.getChannelSnapshot?.(channel.id);
      if (!hasSlides(channel) || now && (now.blanked || 'cue' in now || now.mode === 'auto' && now.playing)) return undefined;
      const items = playlists.find(({ id }) => id === channel.playlistId)?.items ?? [];
      return now?.itemId ? items.find(({ id }) => id === now.itemId) : items[Number(now?.index ?? 0)];
    };
    return endingVideo(sceneVideos(state.scenes.find(({ id }) => id === shows.sceneId)?.layers ?? [], id => state.sources.find(source => source.id === id), slideOn));
  }
  async function show({ outputId, shows }: ShowCard, expected: string, fromMs: number | null) {
    const allow = () => { if (at(outputId ?? PROGRAM).token !== expected) throw new ProductionError(409, 'Someone else changed this screen.'); };
    const run = fromMs === null ? timerRunId(randomUUID()) : onceRunId(randomUUID(), fromMs);
    allow();
    if (outputId && !state.outputs.some(output => output.id === outputId)) throw new ProductionError(404, 'Its screen was removed.');
    if (shows.type === 'scene') {
      const follows = shows.sceneId === FOLLOW_PROGRAM;
      if (!follows && !state.scenes.some(scene => scene.id === shows.sceneId)) throw new ProductionError(404, 'Its scene was deleted.');
      if (outputId) await production.automaticRoute(outputId, follows ? null : { sceneId: shows.sceneId }, allow, run);
      else await production.automaticTake(shows.sceneId, allow, run);
    } else {
      const { channel, items, index } = await slideOf(shows);
      if (!hasSlides(channel)) throw new ProductionError(404, 'Its presentation was deleted.');
      if (index < 0) throw new ProductionError(404, 'Its slide was deleted.');
      // A presentation has one position. This card says which, so every screen that shows it goes there.
      allow(); sendSlide(relay, channel, items, index);
      if (outputId) await production.automaticRoute(outputId, { channel }, allow, run);
      else await production.takeChannel(null, { channel, transition: 'cut', runId: run }, allow);
    }
    return at(outputId ?? PROGRAM).token;
  }
  /** What the cards are called while it runs, also after something was renamed or deleted. */
  async function nameOf(card: WorkflowCard): Promise<string> {
    if (card.kind !== 'show') return card.kind === 'start' ? 'Start' : 'Music fades out';
    const { shows } = card;
    if (shows.type === 'scene') return shows.sceneId === FOLLOW_PROGRAM ? 'Follow Program' : state.scenes.find(scene => scene.id === shows.sceneId)?.name ?? 'Deleted scene';
    const { items, index } = await slideOf(shows);
    return index < 0 ? 'Deleted slide' : slideTitle(items[index], items.slice(0, index + 1).filter(item => item.type !== 'section').length);
  }
  const namesOf = async ({ cards }: WorkflowFlow) => Object.fromEntries(await Promise.all(cards.map(async card => [card.id, await nameOf(card)] as const)));

  const news = (): WorkflowNews => ({ epoch, revision, serverNow: Date.now(), saved: library.saved, run: runner.snapshot(), music });
  const listeners = new Set<() => void>();
  const changed = () => { revision++; relay.injectRemote({ t: 'workflow-state', payload: news() }); for (const tell of listeners) tell(); };
  const library = new WorkflowLibrary(path.join(options.directory, 'workflows.json'), changed);
  const runner = new WorkflowRunner(path.join(options.directory, 'workflow-run.json'), {
    place: at, show, ending, videos: options.videos, changed, fadeMusic: () => { music = Date.now(); },
  });
  await library.init(); await runner.init();

  async function start(id: string, from: { card?: string; timer?: string }, prepare: () => Promise<void>) {
    const workflow = library.get(id);
    if (!workflow) throw new ProductionError(404, 'The chosen workflow was deleted. Choose another one.');
    if (from.card ? !workflow.cards.some(card => card.id === from.card) : !canStart(workflow)) throw new ProductionError(409, `“${workflow.name}” has nothing to show yet.`);
    if (!options.programReady()) await prepare();
    await runner.start(workflow, await namesOf(workflow), from);
  }

  let ticking = false;
  const tick = () => {
    if (ticking) return; ticking = true;
    void runner.tick().catch(error => console.error('[workflows]', error)).finally(() => { ticking = false; });
  };
  const interval = setInterval(tick, 200); interval.unref();
  const subscriptions = [production.subscribe(next => { state = next; tick(); }), options.onVideos(tick)];

  const router = Router(), id = z.string().min(1).max(160);
  const route = (fn: (req: Request) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => {
    void fn(req).then(body => res.set('Cache-Control', 'no-store').json(body)).catch(next);
  };
  router.use('/workflows', requireSession, (req, _res, next) => {
    const user = readSession(req);
    next(user && userCan(user, '*', 'author') ? undefined : new ProductionError(403, 'Workflows require Studio access.'));
  });
  const saved = async (workflow: ReturnType<WorkflowLibrary['save']>) => ({ workflow: await workflow, saved: library.saved });
  router.get('/workflows', route(async () => ({ ...news(), workflows: library.all() })));
  router.post('/workflows', route(req => saved(library.create(WorkflowInputSchema.parse(req.body)))));
  router.post('/workflows/run', route(async req => { await runner.command(WorkflowCommandSchema.parse(req.body)); return news(); }));
  router.put('/workflows/:id', route(req => saved(library.save(String(req.params.id), z.number().int().parse(req.body?.rev), WorkflowInputSchema.parse(req.body)))));
  router.delete('/workflows/:id', route(req => saved(library.remove(String(req.params.id)))));
  router.post('/workflows/:id/start', route(async req => {
    const { card } = z.object({ card: id.optional() }).strict().parse(req.body ?? {});
    // Whoever presses Start waits for the engine, and hears when it does not come.
    await start(String(req.params.id), { card }, () => options.prepareProgram(req));
    return news();
  }));
  router.use((error: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(error instanceof ProductionError ? error.status : error instanceof z.ZodError ? 422 : 500).json({ error: error instanceof z.ZodError ? error.issues[0].message : error.message });
  });
  return {
    router, runner, library,
    /** For the phones, which press Next as well. */
    run: () => runner.snapshot(), command: (command: WorkflowCommand) => runner.command(command),
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    /** A timer has reached its end. The first pictures don't wait for an engine that has to be started first. */
    startByTimer: (id: string, timer: string) => start(id, { timer }, async () => {
      void options.prepareProgram().catch(error => console.error('[workflows] The engine could not be started:', (error as Error).message));
    }),
    async close() { clearInterval(interval); for (const end of subscriptions) end(); await runner.close(); },
  };
}
