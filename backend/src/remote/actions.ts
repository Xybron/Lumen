import { isDeepStrictEqual } from 'node:util';
import { channelProgramScene } from '../../../shared/channel-scenes.js';
import type { ProductionState } from '../../../shared/production.js';
import { REMOTE_LIMITS, remoteTargetOf } from '../../../shared/remote-control.js';
import type { RemoteAction, RemoteArea } from '../../../shared/remote-control.js';
import { performOnChannel } from './channel-actions.js';
import type { Deck } from './decks.js';
import type { RemoteDeskOptions } from './desk.js';
import type { Holds } from './holds.js';
import { programRun, type Shown } from './live.js';
import { Refused } from './refused.js';
import type { Targets } from './targets.js';
import type { RemoteVisitor } from './types.js';

/** What an action needs from the desk. */
export interface ActionDesk {
  options: RemoteDeskOptions; clock(): number; holds: Holds; targets: Targets;
  /** The channels in the content file as it is now. */
  fresh(): Promise<void>;
  deck(channel: string): Deck | undefined;
  shown(deck: Deck): Shown;
  /** An area changed hands. */
  held(): void;
}

/** A phone's clock is matched to this one, so a tap from further ahead was not made by a person now. */
const AHEAD_MS = 2000;

const setting = (action: Extract<RemoteAction, { do: 'audio' }>) => `${'muted' in action ? action.muted : action.volume}`;

/** The door has checked that it is an action (messages.ts). Whether it may happen is decided here. */
export async function perform(desk: ActionDesk, visitor: RemoteVisitor, action: RemoteAction, at: number): Promise<void> {
  const { holds, targets, options: { production } } = desk, target = remoteTargetOf(action), channel = 'channel' in action ? action.channel : null;
  const deck = () => { const found = desk.deck(channel!); if (!found) throw new Refused('gone'); return found; };
  const area = (): RemoteArea => action.do === 'take' || action.do === 'workflow' ? 'scenes' : action.do === 'audio' ? 'audio' : action.do === 'hold' ? action.area : deck().area;

  /** The whole decision, made twice: first, and again at the moment the change is saved. It changes nothing. */
  const check = (state?: Readonly<ProductionState>) => {
    visitor.check();
    try { desk.options.assertProduction(); } catch { throw new Refused('paused'); }
    const allowed = visitor.areas(), needed = action.do === 'program' ? [area(), 'scenes' as const] : [area()], age = desk.clock() - at;
    if (!needed.every(item => allowed.has(item))) throw new Refused('area');
    if (!(age <= REMOTE_LIMITS.lateMs && age >= -AHEAD_MS)) throw new Refused('late');
    if (at < targets.newest(visitor.phone, target)) throw new Refused('changed');
    if (action.do !== 'hold' || !action.take) for (const item of needed) {
      const by = holds.holder(item);
      if (by && by.phone !== visitor.phone) throw new Refused('held', undefined, { by, area: item });
    }
    if (state) means(state);
  };
  /** Does it still mean what the person saw? */
  const means = (state: Readonly<ProductionState>) => {
    if (action.do === 'audio' && (state.mainAudioSourceId !== action.source || targets.overtaken(target, setting(action), visitor.phone, at))) throw new Refused('changed');
    if (action.do !== 'take' && action.do !== 'program') return;
    if (production.status().state !== 'running') throw new Refused('engine');
    const scene = action.do === 'take' ? state.scenes.find(item => item.id === action.scene) : channelProgramScene(state, action.channel)?.scene;
    if (!scene) throw action.do === 'take' ? new Refused('gone') : new Refused('error', 'Show this channel on Program once from the computer first.');
    const run = programRun(state);
    if (run === action.saw || targets.own(target, run, visitor.phone)) return;
    // It is on Program already, so there is nothing left to do. The store sees that too.
    if (state.channelInsert || !(action.do === 'take' ? isDeepStrictEqual(state.program, scene) : state.program?.id === scene.id)) throw new Refused('changed');
  };
  const accept = (taken: RemoteArea | null = area()) => {
    targets.tapped(visitor.phone, target, at);
    if (taken) holds.take(visitor, taken);
    desk.held();
  };
  /** For the store, which asks as the change starts, and again as it is saved. */
  const allow = () => { let saving = false; return (state: Readonly<ProductionState>) => { check(state); if (saving) accept(); saving = true; }; };

  if (channel !== null) await desk.fresh();
  switch (action.do) {
    case 'take': case 'program': {
      const transition = { transition: action.how, ...(action.how === 'fade' && action.ms && { durationMs: action.ms }) };
      const next = await (action.do === 'take' ? production.take({ sceneId: action.scene, ...transition }, allow()) : production.takeChannel({ channelId: action.channel, ...transition }, allow()));
      targets.did(target, programRun(next), visitor.phone); return;
    }
    case 'audio':
      await production.audio({ sourceId: action.source, ...('muted' in action ? { muted: action.muted } : { volume: action.volume }) }, allow());
      targets.did(target, setting(action), visitor.phone); return;
    case 'workflow': {
      const { workflows } = desk.options, run = workflows?.run();
      check();
      if (!run || run.id !== action.run || run.state === 'done') throw new Refused('gone');
      if (run.step !== action.step) throw new Refused('changed');
      await workflows!.command({ type: 'next', run: action.run, step: action.step }); accept(); return;
    }
    case 'hold': check(); if (!action.take) holds.release(visitor.phone, action.area); accept(action.take ? action.area : null); return;
    // From this check on nothing is awaited, so what was checked is what changes.
    default: check(); performOnChannel(desk, visitor, action, at, deck(), check); accept();
  }
}
