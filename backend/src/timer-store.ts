import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicWriteJson } from './atomic.js';
import { ProductionError } from './production-store.js';
import { defaultTimerConfig, timerScheduledStart, timerValue } from '../../shared/timers.js';
import type { TimerAction, TimerCommand, TimerConfig, TimerRuntime, TimerState } from '../../shared/timers.js';
import type { Channel } from './schema.js';

interface ActionRun { steps: TimerAction[]; index: number; dueAt: number; programToken: string; generation: number }
interface Entry { config: TimerConfig; runtime: TimerRuntime; run?: ActionRun }
export interface TimerDependencies {
  channels(): Promise<Channel[]>;
  visible(channelId: string): boolean;
  programToken(): string;
  execute(action: Exclude<TimerAction, { type: 'wait' }>, expectedProgram: string): Promise<string>;
  presentTimer?(channelId: string, expectedProgram: string): Promise<void>;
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
        if (entry.runtime.schedule && (!Number.isFinite(entry.runtime.schedule.startAt) || !Number.isFinite(entry.runtime.schedule.armedAt))) throw new Error('Timer schedule is invalid. Existing timers were preserved.');
        if (entry.run) { entry.runtime.actionStatus = 'cancelled'; entry.runtime.actionMessage = 'Actions stopped when the station restarted.'; delete entry.run; }
        this.entries.set(id, entry);
      }
    }
    await this.sync(true);
    await this.persist();
  }
  private serial<T>(fn: () => Promise<T>) { const run = this.chain.then(fn); this.chain = run.catch(() => {}); return run; }
  private fresh(id: string, config: TimerConfig): Entry {
    return { config: structuredClone(config), runtime: { channelId: id, generation: 0, running: false, started: false, valueMs: config.mode === 'elapsed' ? 0 : config.durationMs,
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
      const armed = entry.runtime.schedule?.status === 'armed' ? { ...entry.runtime.schedule } : undefined;
      const scheduleChanged = armed && this.timingKey(entry.config) !== this.timingKey(config);
      if (previous && (previous.config.mode !== config.mode || previous.config.targetAt !== config.targetAt && config.mode === 'date')) {
        const generation = entry.runtime.generation + 1;
        Object.assign(entry, this.fresh(channel.id, config)); entry.runtime.generation = generation; delete entry.run;
      } else if (previous && previous.config.durationMs !== config.durationMs && !entry.runtime.running) {
        entry.runtime.valueMs = config.mode === 'elapsed' ? 0 : config.durationMs; entry.runtime.started = false; entry.runtime.finished = false; entry.runtime.fired = false;
      }
      if (entry.run && !config.actionsEnabled) this.cancel(entry, 'Automatic actions were disabled.');
      entry.config = structuredClone(config);
      if (scheduleChanged) {
        this.restart(entry, false);
        entry.runtime.schedule = { ...armed, status: 'cancelled', message: 'Timing changed. Arm the timer again when ready.' };
      }
      const onProgram = this.deps.visible(channel.id);
      if (initial) {
        if (onProgram) this.visible.add(channel.id);
        if (entry.runtime.schedule?.status === 'armed' && this.now() >= entry.runtime.schedule.startAt) await this.activateSchedule(entry, true);
        if (['countdown', 'date'].includes(config.mode) && timerValue(config, entry.runtime, this.now()) <= 0) {
          entry.runtime.finished = entry.runtime.fired = true;
          if (config.atZero !== 'overtime') entry.runtime.running = false;
          if (config.atZero !== 'overtime') entry.runtime.valueMs = 0;
        }
      } else {
        // A prepared or armed schedule is never started by a scene change.
        // Once started it also keeps its deadline when leaving/reentering Program.
        const scheduled = config.schedule && config.schedule.mode !== 'manual';
        if (!scheduled && onProgram && !this.visible.has(channel.id) && !['date', 'clock'].includes(config.mode)) {
          if (config.entry === 'restart') this.restart(entry, true);
          else this.start(entry);
        }
        if (!scheduled && !onProgram && this.visible.has(channel.id) && config.exit === 'pause') this.pause(entry);
        if (onProgram) this.visible.add(channel.id); else this.visible.delete(channel.id);
      }
    }
  }
  private timingKey(config: TimerConfig) {
    return JSON.stringify([config.mode, config.durationMs, config.targetAt, config.schedule, config.entry, config.exit,
      config.atZero, config.endMessage, config.actionsEnabled, config.actions]);
  }
  private async activateSchedule(entry: Entry, recovering = false) {
    const schedule = entry.runtime.schedule!;
    this.restart(entry, true);
    const runtime = entry.runtime;
    runtime.anchorMs = schedule.startAt;
    runtime.schedule = { ...schedule, status: 'started', message: recovering ? 'Clock caught up after reopening Lumen. Program was not changed.' : '' };
    const missed = entry.config.mode === 'countdown' && this.now() >= schedule.startAt + entry.config.durationMs;
    if (missed) {
      runtime.schedule.status = 'missed'; runtime.schedule.message = 'The scheduled timer ended while Lumen was unavailable. No Program actions were replayed.';
      runtime.finished = runtime.fired = true;
      if (entry.config.atZero !== 'overtime') { runtime.running = false; runtime.valueMs = 0; }
    }
    if (recovering) return;
    // Persist the consumed trigger before changing Program. A crash can never
    // repeat an automatic take; the timer remains anchored to its planned time.
    await this.persist();
    if (!missed && entry.config.schedule?.takeOnStart) {
      try {
        if (!this.deps.presentTimer) throw new Error('Automatic Program output is unavailable.');
        await this.deps.presentTimer(runtime.channelId, this.deps.programToken());
        if (this.deps.visible(runtime.channelId)) this.visible.add(runtime.channelId);
      } catch (error) { runtime.schedule.message = `Timer started, but could not go to Program: ${(error as Error).message}`; }
      await this.persist();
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
    entry.runtime.anchorMs = this.now(); entry.runtime.running = true; entry.runtime.started = true;
  }
  private pause(entry: Entry) {
    if (!entry.runtime.running) return;
    entry.runtime.valueMs = timerValue(entry.config, entry.runtime, this.now()); entry.runtime.anchorMs = this.now(); entry.runtime.running = false;
  }
  private restart(entry: Entry, running: boolean) {
    const generation = entry.runtime.generation + 1;
    Object.assign(entry, this.fresh(entry.runtime.channelId, entry.config)); entry.runtime.generation = generation; entry.runtime.running = running; entry.runtime.started = running; delete entry.run;
  }
  private cancel(entry: Entry, message: string) { delete entry.run; entry.runtime.actionStatus = 'cancelled'; entry.runtime.actionMessage = message; }
  command(channelId: string, command: TimerCommand, prepareScheduledStart?: (config: TimerConfig) => Promise<void>) {
    return this.serial(async () => {
      await this.sync();
      const entry = this.entries.get(channelId);
      if (!entry) throw new ProductionError(404, 'This timer is no longer available.');
      if (command.type === 'cancel-actions') this.cancel(entry, 'Actions stopped by the operator.');
      else if (command.type === 'disarm') {
        if (entry.runtime.schedule?.status === 'armed') entry.runtime.schedule = { ...entry.runtime.schedule, status: 'cancelled', message: 'Schedule cancelled.' };
      }
      else if (['date', 'clock'].includes(entry.config.mode)) throw new ProductionError(422, 'This timer follows its clock. Edit its target time instead.');
      else if (command.type === 'arm') {
        if (entry.runtime.schedule?.status === 'armed') throw new ProductionError(409, 'This timer is already armed. Cancel its schedule before changing the start.');
        const startAt = timerScheduledStart(entry.config, this.now());
        if (startAt === null || !Number.isFinite(startAt) || startAt <= this.now()) throw new ProductionError(422, 'Choose a future start time. For Finish at, allow enough time for the full countdown.');
        const timing = this.timingKey(entry.config);
        await prepareScheduledStart?.(structuredClone(entry.config));
        await this.sync();
        if (this.entries.get(channelId) !== entry || timing !== this.timingKey(entry.config)) throw new ProductionError(409, 'Timer settings changed. Check the schedule and arm it again.');
        const readyAt = this.now(), resolved = timerScheduledStart(entry.config, readyAt)!;
        if (resolved <= readyAt) throw new ProductionError(422, 'The start time passed while preparing. Choose a future time.');
        this.restart(entry, false);
        entry.runtime.schedule = { status: 'armed', startAt: resolved, armedAt: readyAt, message: '' };
      }
      else if (command.type === 'start') {
        if (entry.runtime.schedule?.status === 'armed') {
          const timing = this.timingKey(entry.config);
          await prepareScheduledStart?.(structuredClone(entry.config)); await this.sync();
          if (this.entries.get(channelId) !== entry || entry.runtime.schedule?.status !== 'armed' || timing !== this.timingKey(entry.config)) throw new ProductionError(409, 'Timer settings changed. Check the schedule before starting.');
          entry.runtime.schedule.startAt = this.now(); await this.activateSchedule(entry);
        } else if (entry.runtime.finished && entry.config.atZero !== 'overtime') this.restart(entry, true);
        else this.start(entry);
      }
      else if (command.type === 'pause') this.pause(entry);
      else if (command.type === 'restart') this.restart(entry, entry.runtime.running);
      else if (command.type === 'reset') this.restart(entry, false);
      else if (command.type === 'adjust') {
        if (entry.runtime.schedule?.status === 'armed') throw new ProductionError(409, 'Cancel the schedule before adjusting its time.');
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
        if (entry.runtime.schedule?.status === 'armed' && this.now() >= entry.runtime.schedule.startAt) await this.activateSchedule(entry);
        const { config, runtime } = entry;
        const due = config.mode === 'date' || config.mode === 'countdown' && runtime.running;
        if (due && !runtime.fired && timerValue(config, runtime, this.now()) <= 0) {
          const missedDeadline = runtime.schedule?.status === 'started' && this.now() - (runtime.anchorMs + runtime.valueMs) > 5000;
          runtime.fired = runtime.finished = true;
          if (config.atZero !== 'overtime') { runtime.valueMs = 0; runtime.running = false; }
          if (missedDeadline) { runtime.actionStatus = 'cancelled'; runtime.actionMessage = 'The timer ended while Lumen was unavailable. After-timer actions were not replayed.'; }
          if (!missedDeadline && config.actionsEnabled && config.actions.length && this.visible.has(runtime.channelId)) {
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
