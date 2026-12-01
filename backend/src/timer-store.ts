import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicWriteJson } from './atomic.js';
import { ProductionError } from './production-store.js';
import { defaultTimerConfig, timerValue } from '../../shared/timers.js';
import type { TimerAction, TimerCommand, TimerConfig, TimerRuntime, TimerState } from '../../shared/timers.js';
import type { Channel } from './schema.js';

interface ActionRun { steps: TimerAction[]; index: number; dueAt: number; programToken: string; generation: number }
interface Entry { config: TimerConfig; runtime: TimerRuntime; run?: ActionRun }
export interface TimerDependencies {
  channels(): Promise<Channel[]>;
  visible(channelId: string): boolean;
  programToken(): string;
  execute(action: Exclude<TimerAction, { type: 'wait' }>, expectedProgram: string): Promise<string>;
  changed(state: TimerState): void;
  now?: () => number;
}
/** The station owns all clocks and action runs. Page lifetime never changes them.
 * Commands and ticks serialize; completed runs are persisted before actions.
 * Restarting the station retains clocks but never replays an interrupted cue. */
export class TimerStore {
  private entries = new Map<string, Entry>();
  private channels: Channel[] = [];
  private visible = new Set<string>();
  private chain: Promise<unknown> = Promise.resolve();
  private revision = 0;
  private epoch = randomUUID();
  private closed = false;
  private now: () => number;
  constructor(private directory: string, private deps: TimerDependencies) { this.now = deps.now ?? Date.now; }
  async init() {
    let saved: { version: number; entries: [string, Entry][] } | undefined;
    try { saved = JSON.parse(await fs.readFile(path.join(this.directory, 'timers.json'), 'utf8')); }
    catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    if (saved) {
      if (saved.version !== 1 || !Array.isArray(saved.entries)) throw new Error('Timer storage could not be read. Existing timers were preserved.');
      for (const [id, entry] of saved.entries) {
        if (!entry?.runtime || !Number.isFinite(entry.runtime.valueMs) || !Number.isFinite(entry.runtime.anchorMs)) throw new Error('Timer state is invalid. Existing timers were preserved.');
        if (entry.run) { entry.runtime.actionStatus = 'cancelled'; entry.runtime.actionMessage = 'Actions stopped when the station restarted.'; delete entry.run; }
        this.entries.set(id, entry);
      }
    }
    await this.sync(true);
    await this.persist();
  }
  private serial<T>(fn: () => Promise<T>) { const run = this.chain.then(fn); this.chain = run.catch(() => {}); return run; }
  private fresh(id: string, config: TimerConfig): Entry {
    return { config, runtime: { channelId: id, generation: 0, running: false, valueMs: config.mode === 'elapsed' ? 0 : config.durationMs,
      anchorMs: this.now(), finished: false, fired: false, actionStatus: 'idle', actionIndex: -1, actionMessage: '' } };
  }
  private async sync(initial = false) {
    this.channels = (await this.deps.channels()).filter(channel => channel.kind === 'timer');
    const ids = new Set(this.channels.map(channel => channel.id));
    for (const id of this.entries.keys()) if (!ids.has(id)) { this.entries.delete(id); this.visible.delete(id); }
    for (const channel of this.channels) {
      const previous = this.entries.get(channel.id), config = channel.timer ?? previous?.config ?? defaultTimerConfig();
      if (!previous) this.entries.set(channel.id, this.fresh(channel.id, config));
      const entry = this.entries.get(channel.id)!;
      if (previous && (previous.config.mode !== config.mode || previous.config.targetAt !== config.targetAt && config.mode === 'date')) {
        const generation = entry.runtime.generation + 1;
        Object.assign(entry, this.fresh(channel.id, config)); entry.runtime.generation = generation; delete entry.run;
      } else if (previous && previous.config.durationMs !== config.durationMs && !entry.runtime.running) {
        entry.runtime.valueMs = config.mode === 'elapsed' ? 0 : config.durationMs; entry.runtime.finished = false; entry.runtime.fired = false;
      }
      if (entry.run && !config.actionsEnabled) this.cancel(entry, 'Automatic actions were disabled.');
      entry.config = config;
      const onProgram = this.deps.visible(channel.id);
      if (initial) {
        if (onProgram) this.visible.add(channel.id);
        if (['countdown', 'date'].includes(config.mode) && timerValue(config, entry.runtime, this.now()) <= 0) {
          entry.runtime.finished = entry.runtime.fired = true;
          if (config.atZero !== 'overtime') entry.runtime.running = false;
          if (config.atZero !== 'overtime') entry.runtime.valueMs = 0;
        }
      } else {
        if (onProgram && !this.visible.has(channel.id) && !['date', 'clock'].includes(config.mode)) {
          if (config.entry === 'restart') this.restart(entry, true);
          else this.start(entry);
        }
        if (!onProgram && this.visible.has(channel.id) && config.exit === 'pause') this.pause(entry);
        if (onProgram) this.visible.add(channel.id); else this.visible.delete(channel.id);
      }
    }
  }
  snapshot(): TimerState {
    return { epoch: this.epoch, revision: this.revision, serverNow: this.now(), timers: this.channels.flatMap(channel => {
      const entry = this.entries.get(channel.id);
      return entry ? [{ channelId: channel.id, name: channel.name, config: structuredClone(entry.config), runtime: structuredClone(entry.runtime), onProgram: this.visible.has(channel.id) }] : [];
    }) };
  }
  private async persist() {
    await atomicWriteJson(path.join(this.directory, 'timers.json'), { version: 1, entries: [...this.entries] });
    this.revision++; this.deps.changed(this.snapshot());
  }
  private start(entry: Entry) {
    if (entry.runtime.running || entry.runtime.finished && entry.config.atZero !== 'overtime') return;
    entry.runtime.anchorMs = this.now(); entry.runtime.running = true;
  }
  private pause(entry: Entry) {
    if (!entry.runtime.running) return;
    entry.runtime.valueMs = timerValue(entry.config, entry.runtime, this.now()); entry.runtime.anchorMs = this.now(); entry.runtime.running = false;
  }
  private restart(entry: Entry, running: boolean) {
    const generation = entry.runtime.generation + 1;
    Object.assign(entry, this.fresh(entry.runtime.channelId, entry.config)); entry.runtime.generation = generation; entry.runtime.running = running; delete entry.run;
  }
  private cancel(entry: Entry, message: string) { delete entry.run; entry.runtime.actionStatus = 'cancelled'; entry.runtime.actionMessage = message; }
  command(channelId: string, command: TimerCommand) {
    return this.serial(async () => {
      await this.sync();
      const entry = this.entries.get(channelId);
      if (!entry) throw new ProductionError(404, 'This timer is no longer available.');
      if (command.type === 'cancel-actions') this.cancel(entry, 'Actions stopped by the operator.');
      else if (['date', 'clock'].includes(entry.config.mode)) throw new ProductionError(422, 'This timer follows its clock. Edit its target time instead.');
      else if (command.type === 'start') { if (entry.runtime.finished && entry.config.atZero !== 'overtime') this.restart(entry, true); else this.start(entry); }
      else if (command.type === 'pause') this.pause(entry);
      else if (command.type === 'restart') this.restart(entry, entry.runtime.running);
      else if (command.type === 'adjust') {
        if (entry.config.mode !== 'countdown') throw new ProductionError(422, 'Only countdowns can have time added or removed.');
        const running = entry.runtime.running;
        this.pause(entry); entry.runtime.valueMs = Math.max(0, Math.min(31 * 86400000, entry.runtime.valueMs + command.deltaMs));
        if (entry.runtime.valueMs > 0) { entry.runtime.finished = entry.runtime.fired = false; entry.runtime.generation++; delete entry.run; entry.runtime.actionStatus = 'idle'; entry.runtime.actionMessage = ''; }
        if (running) this.start(entry);
      }
      await this.persist(); return this.snapshot();
    });
  }
  /** Used for both periodic clock completion and immediate Program changes. */
  tick() {
    return this.serial(async () => {
      if (this.closed) return;
      const before = JSON.stringify([...this.entries]), beforeVisible = [...this.visible].join('|');
      await this.sync();
      for (const entry of this.entries.values()) {
        const { config, runtime } = entry;
        const due = config.mode === 'date' || config.mode === 'countdown' && runtime.running;
        if (due && !runtime.fired && timerValue(config, runtime, this.now()) <= 0) {
          runtime.fired = runtime.finished = true;
          if (config.atZero !== 'overtime') { runtime.valueMs = 0; runtime.running = false; }
          if (config.actionsEnabled && config.actions.length && this.visible.has(runtime.channelId)) {
            entry.run = { steps: structuredClone(config.actions), index: 0, dueAt: this.now(), programToken: this.deps.programToken(), generation: runtime.generation };
            runtime.actionStatus = 'running'; runtime.actionMessage = 'Starting after-timer actions.';
          }
        }
      }
      if (before !== JSON.stringify([...this.entries]) || beforeVisible !== [...this.visible].join('|')) await this.persist();
      for (const entry of this.entries.values()) await this.advance(entry);
    });
  }
  private async advance(entry: Entry) {
    const run = entry.run;
    if (!run) return;
    if (run.programToken !== this.deps.programToken()) { this.cancel(entry, 'Program changed. Remaining actions were stopped.'); await this.persist(); return; }
    if (this.now() < run.dueAt) return;
    if (run.index >= run.steps.length) { delete entry.run; entry.runtime.actionStatus = 'complete'; entry.runtime.actionMessage = 'After-timer actions complete.'; await this.persist(); return; }
    const action = run.steps[run.index];
    entry.runtime.actionIndex = run.index; run.index++;
    entry.runtime.actionMessage = action.type === 'wait' ? `Waiting ${action.seconds} seconds…` : action.type === 'scene' ? 'Showing scene…' : 'Showing presentation…';
    // Journal before the external effect: a crash cannot replay a committed cue.
    await this.persist();
    try {
      if (action.type === 'wait') run.dueAt = this.now() + action.seconds * 1000;
      else { run.programToken = await this.deps.execute(action, run.programToken); run.dueAt = this.now(); }
    } catch (error) { delete entry.run; entry.runtime.actionStatus = 'error'; entry.runtime.actionMessage = (error as Error).message; }
    await this.persist();
  }
  async close() { this.closed = true; await this.chain; }
}
