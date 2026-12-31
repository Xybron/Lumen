import { randomBytes } from 'node:crypto';
import { channelProgramScene } from '../../../shared/channel-scenes.js';
import { programChannelVisible } from '../../../shared/program-channel.js';
import { cardWords, pathNow } from '../../../shared/workflow-run.js';
import type { WorkflowRun } from '../../../shared/workflows.js';
import type { ProductionState, StudioStatus } from '../../../shared/production.js';
import type { RemoteArea, RemoteAudio, RemoteChannel, RemoteEngine, RemoteProgram, RemoteScene, RemoteWorkflow } from '../../../shared/remote-control.js';
import type { Deck } from './decks.js';
import { guard } from './guard.js';
import { programRun, type Shown } from './live.js';
import type { RemoteSection } from './types.js';

/** What phones see, in named parts. A part gets a new version only when its JSON changed. All parts share one
 * rising count with a random start, so a channel that goes and comes back, or a station that started again,
 * never has a version some phone already saw for something else. */
export class Sections {
  readonly all = new Map<string, RemoteSection>();
  private texts = new Map<string, string>();
  private listeners = new Set<() => void>();
  private start = randomBytes(6).toString('hex'); private count = 0; private telling = false;

  subscribe(listener: () => void) {
    const tell = guard('a push', listener);
    this.listeners.add(tell); return () => { this.listeners.delete(tell); };
  }
  /** One part that can't be made, because something saved is damaged, stays as it was. The others go on. */
  put(name: string, area: RemoteArea | null, build: () => unknown) {
    let d: unknown, text: string;
    try { d = build(); text = JSON.stringify(d); } catch (error) { console.error('[remote] what phones see:', error); return; }
    if (this.texts.get(name) === text) return;
    this.texts.set(name, text); this.all.set(name, { v: `${this.start}.${++this.count}`, d, area }); this.tell();
  }
  drop(name: string) { this.texts.delete(name); if (this.all.delete(name)) this.tell(); }
  /** Once for everything that changed in one go, and never inside the change itself. */
  private tell() {
    if (this.telling) return;
    this.telling = true;
    queueMicrotask(() => { this.telling = false; for (const listener of [...this.listeners]) listener(); });
  }
}

const ENGINE = { offline: 'off', starting: 'starting', running: 'on', error: 'error' } as const;
export const engineSection = ({ state, recording, broadcast }: StudioStatus, rest: RemoteEngine['rest']): RemoteEngine =>
  ({ state: ENGINE[state], recording: !!recording, streaming: !!broadcast && ['starting', 'live', 'stopping'].includes(broadcast.state), rest });

export const programSection = (state: Readonly<ProductionState>): RemoteProgram =>
  ({ sceneId: state.program?.id ?? null, name: state.program?.name ?? '', run: programRun(state) });

export const scenesSection = ({ scenes }: Readonly<ProductionState>, editing: { has(scene: string): boolean }): RemoteScene[] =>
  scenes.map(({ id, name, background, backgroundGradient }) => ({ id, name, background, ...(backgroundGradient && { backgroundGradient }), ...(editing.has(id) && { editing: true as const }) }));

export function audioSection({ sources, mainAudioSourceId, masterMuted }: Readonly<ProductionState>, status: StudioStatus): RemoteAudio | null {
  const main = sources.find(source => source.id === mainAudioSourceId);
  return main ? { source: main.id, name: main.name, volume: main.audio.volume, muted: main.audio.muted, masterMuted, status: status.sources[main.id] ?? 'missing' } : null;
}

export const channelSection = ({ id, name, kind, area, order, list }: Deck, { live, hidden }: Shown, state: Readonly<ProductionState>,
  worship: Pick<RemoteChannel, 'list' | 'versionId' | 'setlist'> | null): RemoteChannel =>
  ({ id, name, kind, area, order, live, hidden, onProgram: programChannelVisible(state, id), hasScene: !!channelProgramScene(state, id), list, ...worship });

/** Two clocks never agree to the millisecond. This much apart is still the same moment, and nothing new to send. */
const SAME_MS = 400;
/** `ahead` is how much further the station's clock is than the time of day. */
export function workflowSection(run: WorkflowRun, outputs: ProductionState['outputs'], ahead: number, before?: RemoteWorkflow): RemoteWorkflow {
  const { card, wait, next } = pathNow(run.path, run.flow), screen = (id: string) => outputs.find(output => output.id === id)?.name ?? 'a removed screen';
  const words = (id: string) => cardWords(run.flow, run.names, id, screen), started = !!card && run.flow.cards.some(item => item.id === card && item.kind !== 'start');
  const exact = run.state === 'running' && wait?.at != null ? Math.round(wait.at + ahead) : null, last = before?.run === run.id ? before.at : null;
  return { run: run.id, step: run.step, name: run.name, state: run.state, now: started ? words(card) : run.name, next: run.state === 'done' ? [] : next.map(words),
    at: exact !== null && last !== null && Math.abs(last - exact) < SAME_MS ? last : exact };
}
