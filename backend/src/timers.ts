import { Router, type Request, type Response, type NextFunction } from 'express';
import { randomUUID } from 'node:crypto';
import { readSession, requireSession, userCan } from './auth.js';
import { ProductionError, type ProductionStore } from './production-store.js';
import { TimerStore } from './timer-store.js';
import { TimerCommandSchema } from './timer-schema.js';
import { programChannelVisible } from '../../shared/program-channel.js';
import type { Content, Channel } from './schema.js';
import type { RelayHandle } from './ws.js';
import type { TimerAction } from '../../shared/timers.js';
import type { StudioScene } from '../../shared/production.js';
import { timerScheduledStart } from '../../shared/timers.js';

export async function createTimers(options: { directory: string; content(): Promise<Content>; production: ProductionStore; relay: RelayHandle; prepareProgram?(req?: Request): Promise<void>; programReady?(): boolean }) {
  const { production, relay } = options;
  const programToken = () => { const state = production.get(); return `${state.programTransition?.id ?? ''}:${state.program?.id ?? ''}:${state.channelInsert?.id ?? ''}`; };
  function guard(expected: string) { if (programToken() !== expected) throw new ProductionError(409, 'Program changed. Remaining actions were stopped.'); }
  async function sceneFor(channel: Channel, expected: string) {
    guard(expected);
    const state = production.get();
    const existing = state.scenes.find(scene => scene.id.startsWith('presentation_') && scene.layers.some(layer => layer.kind === 'source' && state.sources.some(source => source.id === layer.sourceId && source.channelId === channel.id)));
    if (existing) return existing.id;
    if (state.scenes.length >= 60) throw new ProductionError(409, 'Remove an unused scene before presenting another channel.');
    let source = state.sources.find(source => source.kind === 'channel' && source.channelId === channel.id);
    if (!source) {
      if (state.sources.length >= 40) throw new ProductionError(409, 'Remove an unused source before presenting another channel.');
      source = { id: `channel_${randomUUID()}`, name: channel.name.slice(0, 100), kind: 'channel', channelId: channel.id, loop: false, audio: { volume: 1, muted: true, mode: 'follow', delayMs: 0 } };
      state.sources.push(source);
    }
    const scene: StudioScene = { id: `presentation_${randomUUID()}`, name: channel.name.slice(0, 100), background: '#000000', layers: [{
      id: `layer_${randomUUID()}`, name: channel.name.slice(0, 100), kind: 'source', sourceId: source.id, visible: true, locked: false,
      x: 0, y: 0, width: 100, height: 100, opacity: 1, fit: 'contain', text: '', color: '#ffffff', background: '#00000000', fontSize: 72, fontWeight: 400, align: 'center', radius: 0, channelStyle: 'slide',
    }] };
    state.scenes.push(scene); await production.save(state); guard(expected); return scene.id;
  }
  async function execute(action: Exclude<TimerAction, { type: 'wait' }>, expected: string) {
    guard(expected); let sceneId: string;
    if (action.type === 'scene') sceneId = action.sceneId;
    else {
      const content = await options.content(), channel = content.channels.find(channel => channel.id === action.channelId);
      if (!channel || !['presentation', 'prayer', 'announcement', 'notes'].includes(channel.kind)) throw new ProductionError(404, 'The selected presentation is no longer available.');
      const items = content.playlists.find(playlist => playlist.id === channel.playlistId)?.items ?? [], index = items.findIndex(item => item.type !== 'section');
      if (index < 0) throw new ProductionError(409, `“${channel.name}” has no slides to show.`);
      sceneId = await sceneFor(channel, expected); guard(expected);
      const payload = { channelId: channel.id, playlistId: channel.playlistId, index, itemId: items[index].id, mode: 'manual', playing: false,
        blanked: false, startedAt: null, elapsedMs: 0, durationMs: items[index].durationMs, listeningManual: true };
      relay.injectRemote({ t: 'state', channel: channel.id, payload });
      relay.injectRemote({ t: 'mobile-channel-state', channel: channel.id, payload });
    }
    await production.command(production.get().revision, { type: 'take', sceneId, transition: 'cut', swapPreview: false }, () => guard(expected));
    return programToken();
  }
  const store = new TimerStore(options.directory, {
    channels: async () => (await options.content()).channels,
    visible: id => programChannelVisible(production.get(), id), programToken, execute,
    presentTimer: async (id, expected) => {
      if (options.programReady && !options.programReady()) throw new ProductionError(409, 'The engine is stopped. Start the engine and send the timer to Program.');
      const channel = (await options.content()).channels.find(channel => channel.id === id && channel.kind === 'timer');
      if (!channel) throw new ProductionError(404, 'This timer is no longer available.');
      const sceneId = await sceneFor(channel, expected);
      await production.command(production.get().revision, { type: 'take', sceneId, transition: 'cut', swapPreview: false }, () => guard(expected));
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
    const expected = programToken();
    const sceneId = await sceneFor(channel, expected);
    await production.command(production.get().revision, { type: 'take', sceneId, transition: 'cut', swapPreview: false }, () => { authorize(req, id, true); guard(expected); });
    await store.tick(); res.json({ state: store.snapshot(), sceneId });
  }));
  router.use((error: Error, _req: Request, res: Response, _next: NextFunction) => {
    res.status(error instanceof ProductionError ? error.status : error.name === 'ZodError' ? 422 : 500).json({ error: error.message });
  });
  return { router, store, async close() { clearInterval(interval); unsubscribe(); await store.close(); } };
}
