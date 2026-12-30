import { Router, type Request, type Response, type NextFunction } from 'express';
import { readSession, requireSession, userCan } from './auth.js';
import { ProductionError, type ProductionStore } from './production-store.js';
import { TimerStore } from './timer-store.js';
import { TimerCommandSchema } from './timer-schema.js';
import { programChannelVisible, screensWithChannel } from '../../shared/program-channel.js';
import type { Content, Channel } from './schema.js';
import type { RelayHandle } from './ws.js';
import type { TimerChange } from '../../shared/timers.js';
import { FOLLOW_PROGRAM, timerScheduledStart } from '../../shared/timers.js';

export async function createTimers(options: { directory: string; content(): Promise<Content>; production: ProductionStore; relay: RelayHandle; prepareProgram?(req?: Request): Promise<void>; programReady?(): boolean }) {
  const { production, relay } = options;
  /** What Program or one screen shows now, for noticing that someone else changed it. */
  const place = (outputId: string | null) => {
    const state = production.get();
    if (!outputId) return { name: 'Program', token: `${state.programTransition?.id ?? ''}:${state.program?.id ?? ''}:${state.channelInsert?.id ?? ''}` };
    const output = state.outputs.find(output => output.id === outputId);
    return { name: output?.name ?? 'A screen', token: output ? `${output.mode}:${output.sceneRunId ?? ''}:${output.scene?.id ?? ''}` : 'removed' };
  };
  function guard(expected: string, outputId: string | null = null) {
    const { name, token } = place(outputId);
    if (token !== expected) throw new ProductionError(409, `${name} changed, so the remaining actions were stopped.`);
  }
  // Timers use the same linked scene as the channel's Send to Program button,
  // with a Cut, so automation never makes a second scene for a channel.
  async function present(channel: Channel, expected: string, authorize: () => void = () => guard(expected), byTimer = false) {
    guard(expected);
    const state = await production.takeChannel(null, { channel, transition: 'cut', byTimer }, authorize);
    return state.program?.id ?? '';
  }
  async function execute(action: TimerChange, expected: string) {
    const { outputId } = action, allow = () => guard(expected, outputId);
    allow();
    if (action.type === 'scene') {
      if (outputId) await production.automaticRoute(outputId, action.sceneId === FOLLOW_PROGRAM ? null : { sceneId: action.sceneId }, allow);
      else await production.automaticTake(action.sceneId, allow);
    } else {
      const content = await options.content(), channel = content.channels.find(channel => channel.id === action.channelId);
      if (!channel || !['presentation', 'prayer', 'announcement', 'notes'].includes(channel.kind)) throw new ProductionError(404, 'The selected presentation is no longer available.');
      const items = content.playlists.find(playlist => playlist.id === channel.playlistId)?.items ?? [], index = items.findIndex(item => item.type !== 'section');
      if (index < 0) throw new ProductionError(409, `“${channel.name}” has no slides to show.`);
      const payload = { channelId: channel.id, playlistId: channel.playlistId, index, itemId: items[index].id, mode: 'manual', playing: false,
        blanked: false, startedAt: null, elapsedMs: 0, durationMs: items[index].durationMs, listeningManual: true };
      // A presentation has one position, wherever it shows. It starts from its first slide, but a change of one
      // screen never moves, or brings back, what people have on Program or on another screen.
      const state = production.get(), followed = !!outputId
        && (programChannelVisible(state, channel.id) || screensWithChannel(state, channel.id).some(output => output.id !== outputId));
      if (!followed) for (const t of ['state', 'mobile-channel-state']) relay.injectRemote({ t, channel: channel.id, payload });
      if (outputId) await production.automaticRoute(outputId, { channel }, allow);
      else await present(channel, expected, allow, true);
    }
    return place(outputId).token;
  }
  const store = new TimerStore(options.directory, {
    channels: async () => (await options.content()).channels,
    shown: id => { const state = production.get(), program = programChannelVisible(state, id); return { program, screen: program || screensWithChannel(state, id).length > 0 }; },
    place, execute,
    presentTimer: async (id, expected) => {
      if (options.programReady && !options.programReady()) throw new ProductionError(409, 'The engine is stopped. Start the engine and send the timer to Program.');
      const channel = (await options.content()).channels.find(channel => channel.id === id && channel.kind === 'timer');
      if (!channel) throw new ProductionError(404, 'This timer is no longer available.');
      await present(channel, expected);
    },
    changed: payload => relay.injectRemote({ t: 'timer-state', payload }),
  });
  await store.init();
  const prepared = new Set<string>();
  let ticking = false;
  const tick = () => {
    // Re-prepare future automatic outputs after a station restart, without
    // blocking the clock queue or repeatedly overriding a manual engine stop.
    const armed = store.snapshot().timers.filter(timer => timer.runtime.schedule?.status === 'armed' && timer.config.schedule?.takeOnStart);
    const keys = new Set(armed.map(timer => `${timer.channelId}:${timer.runtime.generation}`));
    for (const key of prepared) if (!keys.has(key)) prepared.delete(key);
    for (const timer of armed) {
      const key = `${timer.channelId}:${timer.runtime.generation}`;
      if (!prepared.has(key)) {
        prepared.add(key);
        if (!options.programReady?.() && timer.runtime.schedule!.startAt > Date.now()) void options.prepareProgram?.().catch(error => console.error('[timers] Scheduled output preparation failed:', error.message));
      }
    }
    if (ticking) return; ticking = true;
    void store.tick().catch(error => console.error('[timers]', error.message)).finally(() => { ticking = false; });
  };
  const interval = setInterval(tick, 200); interval.unref();
  const unsubscribe = production.subscribe(tick);
  const router = Router();
  const route = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => { void fn(req, res).catch(next); };
  function authorize(req: Request, channelId: string, global = false) {
    const user = readSession(req);
    if (!user || !userCan(user, channelId, 'author') || global && !userCan(user, '*', 'author')) throw new ProductionError(403, global ? 'Sending a timer to Program requires Studio access.' : 'You do not have permission to control this timer.');
  }
  router.get('/timers', route(async (_req, res) => { await store.tick(); res.set('Cache-Control', 'no-store').json(store.snapshot()); }));
  router.post('/timers/:id/command', requireSession, route(async (req, res) => {
    const id = String(req.params.id); authorize(req, id);
    const command = TimerCommandSchema.parse(req.body);
    let programPrepared = false;
    if (command.type === 'arm' || command.type === 'start') {
      const config = (await options.content()).channels.find(channel => channel.id === id && channel.kind === 'timer')?.timer;
      if (config?.schedule?.takeOnStart && (command.type === 'arm' || store.snapshot().timers.find(timer => timer.channelId === id)?.runtime.schedule?.status === 'armed')) {
        authorize(req, id, true);
        if (command.type === 'arm') {
          const at = timerScheduledStart(config, Date.now());
          if (at === null || !Number.isFinite(at) || at <= Date.now()) throw new ProductionError(422, 'Choose a future start time before arming.');
        }
        // Engine startup must not hold the timer command queue: other timers
        // and the renderer's initial timer-state request continue normally.
        await options.prepareProgram?.(req); programPrepared = true;
      }
    }
    res.json(await store.command(id, command, async config => {
      authorize(req, id, !!config.schedule?.takeOnStart);
      if (config.schedule?.takeOnStart && !programPrepared) throw new ProductionError(409, 'Program settings changed. Check the timer and arm it again.');
    }));
  }));
  router.post('/timers/:id/present', requireSession, route(async (req, res) => {
    const id = String(req.params.id); authorize(req, id, true);
    const channel = (await options.content()).channels.find(channel => channel.id === id && channel.kind === 'timer');
    if (!channel) throw new ProductionError(404, 'This timer is no longer available.');
    const expected = place(null).token;
    const sceneId = await present(channel, expected, () => { authorize(req, id, true); guard(expected); });
    await store.tick(); res.json({ state: store.snapshot(), sceneId });
  }));
  router.use((error: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(error instanceof ProductionError ? error.status : error.name === 'ZodError' ? 422 : 500).json({ error: error.message });
  });
  return { router, store, async close() { clearInterval(interval); unsubscribe(); await store.close(); } };
}
