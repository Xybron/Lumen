import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { atomicWriteJson } from './atomic.js';
import { ProductionError } from './production-store.js';
import { defaultTimerConfig, nextChanges, timerAfter, timerEnd, timerScheduledStart, timerValue } from '../../shared/timers.js';
import type { TimerChange, TimerCommand, TimerConfig, TimerNext, TimerRuntime, TimerState, TimerStep } from '../../shared/timers.js';
import type { Channel } from './schema.js';

/** What a timer does after its end. `tokens` says, for Program and each screen it still changes, what was there
 * as it ended or what it put there itself. Anything else means that someone else has changed it since. */
interface ActionRun { steps: TimerStep[]; index: number; dueAt: number; tokens: Record<string, string> }
interface Entry { config: TimerConfig; runtime: TimerRuntime; run?: ActionRun }
/** After a save that failed, the clock tries again this often. */
const SAVE_AGAIN_MS = 2000;
/** An automatic change that is later than this, because the computer slept, would only take people by surprise. */
const TOO_LATE_MS = 5000;
const isChange = (step: TimerStep): step is TimerChange => step.type !== 'wait';
const changesLeft = (run: ActionRun) => run.steps.slice(run.index).filter(isChange);
const PROGRAM = 'program', tokenKey = (outputId: string | null) => outputId ?? PROGRAM;
export interface TimerDependencies {
  channels(): Promise<Channel[]>;
  /** Whether people see the timer now: on Program, and on any screen at all. */
  shown(channelId: string): { program: boolean; screen: boolean };
  /** Program (null) or one screen. Its token changes whenever anyone changes what it shows. */
  place(outputId: string | null): { name: string; token: string };
  /** Makes the change if the place still has this token, and gives its new one. */
  execute(change: TimerChange, expected: string, channelId: string): Promise<string>;
  presentTimer?(channelId: string, expectedProgram: string): Promise<void>;
  changed(state: TimerState): void;
  now?: () => number;
}
/** The station owns all clocks and action runs. Page lifetime never changes them.
 * Commands and ticks serialize; completed runs are persisted before actions.
 * Restarting the station retains clocks but never replays an interrupted cue,
 * whatever the last save held, so a disk that fails never holds an action up. */
export class TimerStore {
  private entries = new Map<string, Entry>();
  private channels: Channel[] = [];
  private visible = new Set<string>();
  private onScreen = new Set<string>();
  private chain: Promise<unknown> = Promise.resolve();
  private revision = 0;
  private epoch = randomUUID();
  private closed = false;
  private unsavedSince: number | null = null;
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
        if (entry.run) this.cancel(entry, 'Lumen was restarted, so the remaining actions were stopped.');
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
    for (const id of this.entries.keys()) if (!ids.has(id)) { this.entries.delete(id); this.visible.delete(id); this.onScreen.delete(id); }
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
        // It counts from its new time, so it has its actions again. What the last run said about them is over too.
        this.allowActions(entry);
      }
      const { enabled } = timerAfter(config);
      if (entry.run && !enabled) this.cancel(entry, 'The actions were switched off, so the remaining ones were stopped.');
      if (enabled && previous && !timerAfter(previous.config).enabled) this.allowActions(entry);
      entry.config = structuredClone(config);
      if (scheduleChanged) {
        this.restart(entry, false);
        entry.runtime.schedule = { ...armed, status: 'cancelled', message: 'Timing changed. Arm the timer again when ready.' };
      }
      const { program: onProgram, screen } = this.deps.shown(channel.id);
      if (screen) this.onScreen.add(channel.id); else this.onScreen.delete(channel.id);
      if (initial) {
        if (onProgram) this.visible.add(channel.id);
        if (entry.runtime.schedule?.status === 'armed' && this.now() >= entry.runtime.schedule.startAt) await this.activateSchedule(entry, true);
        if (['countdown', 'date'].includes(config.mode) && timerValue(config, entry.runtime, this.now()) <= 0) {
          if (previous && !entry.runtime.fired && !entry.runtime.actionsCancelled && timerAfter(config).acts) this.skip(entry, 'This timer ended while Lumen was closed, so nothing was switched.');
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
      config.atZero, config.endMessage, config.actionsEnabled, config.actions, config.after]);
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
    await this.keep();
    if (!missed && entry.config.schedule?.takeOnStart) {
      try {
        if (!this.deps.presentTimer) throw new Error('Automatic Program output is unavailable.');
        await this.deps.presentTimer(runtime.channelId, this.deps.place(null).token);
        const { program, screen } = this.deps.shown(runtime.channelId);
        if (program) this.visible.add(runtime.channelId);
        if (screen) this.onScreen.add(runtime.channelId);
      } catch (error) { runtime.schedule.message = `Timer started, but could not go to Program: ${this.reason(error)}`; }
      await this.keep();
    }
  }
  snapshot(): TimerState {
    return { epoch: this.epoch, revision: this.revision, serverNow: this.now(), timers: this.channels.flatMap(channel => {
      const entry = this.entries.get(channel.id);
      return entry ? [{ channelId: channel.id, name: channel.name, config: structuredClone(entry.config), runtime: structuredClone(entry.runtime),
        onProgram: this.visible.has(channel.id), onScreen: this.onScreen.has(channel.id), next: structuredClone(this.next(entry)) }] : [];
    }) };
  }
  /** What this timer changes next, for the warning that every page counts down. */
  private next({ config, runtime, run }: Entry): TimerNext | null {
    if (run) return nextChanges(run.steps.slice(run.index), run.dueAt);
    const { acts, when, steps } = timerAfter(config), end = timerEnd(config, runtime);
    if (end === null || !acts || runtime.fired || runtime.actionsCancelled || when === 'on-screen' && !this.onScreen.has(runtime.channelId)) return null;
    return nextChanges(steps, end);
  }
  private async persist() {
    try {
      await atomicWriteJson(path.join(this.directory, 'timers.json'), { version: 1, entries: [...this.entries] });
      this.unsavedSince = null;
    } catch (error) { this.unsavedSince = this.now(); throw error; }
    finally { this.revision++; this.deps.changed(this.snapshot()); }
  }
  /** The clock's own saves. One that fails is tried again later, and never stops what the clock is doing. */
  private async keep() {
    const again = this.unsavedSince !== null;
    try { await this.persist(); }
    catch (error) { if (!again) console.error('[timers] Saving failed. It is tried again until it works:', (error as Error).message); }
  }
  private reason(error: unknown) {
    if (!(error as NodeJS.ErrnoException).syscall) return (error as Error).message;
    console.error('[timers] Program could not be saved:', (error as Error).message);
    return 'Lumen could not save the change, so everything stayed as it was.';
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
  /** The actions that someone cancelled, and what the last run said about them, belong to that run alone. */
  private allowActions(entry: Entry) {
    delete entry.runtime.actionsCancelled;
    if (!entry.run) { entry.runtime.actionStatus = 'idle'; entry.runtime.actionMessage = ''; delete entry.runtime.actionFailed; }
  }
  /** The timer ended, but its actions could not run. The operator has to see that, and why. */
  private skip(entry: Entry, message: string) { delete entry.run; entry.runtime.actionStatus = 'skipped'; entry.runtime.actionMessage = message; }
  command(channelId: string, command: TimerCommand, prepareScheduledStart?: (config: TimerConfig) => Promise<void>) {
    return this.serial(async () => {
      await this.sync();
      const entry = this.entries.get(channelId);
      if (!entry) throw new ProductionError(404, 'This timer is no longer available.');
      if (command.type === 'cancel-actions') {
        const { runtime } = entry;
        if (entry.run) this.cancel(entry, 'Stopped by the operator. The remaining actions did not run.');
        else if (runtime.fired) throw new ProductionError(409, 'Too late to cancel. This timer has already ended.');
        else if (!timerAfter(entry.config).acts) throw new ProductionError(409, 'Nothing is set to switch when this timer ends.');
        else { this.cancel(entry, 'Cancelled by the operator, so nothing was switched.'); runtime.actionsCancelled = true; }
      }
      else if (command.type === 'restore-actions') {
        if (entry.runtime.fired) throw new ProductionError(409, 'Too late to undo. This timer has already ended.');
        // Someone else may have undone it already.
        if (entry.runtime.actionsCancelled) this.allowActions(entry);
      }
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
        if (entry.runtime.valueMs > 0) { entry.runtime.finished = entry.runtime.fired = false; entry.runtime.generation++; delete entry.run; this.allowActions(entry); }
        if (running) this.start(entry);
      }
      await this.persist(); return this.snapshot();
    });
  }
  private picture() { return JSON.stringify([[...this.entries], [...this.visible], [...this.onScreen]]); }
  /** Used for both periodic clock completion and immediate Program changes. */
  tick() {
    return this.serial(async () => {
      if (this.closed) return;
      const before = this.picture(), ended = new Map<Entry, number>();
      await this.sync();
      for (const entry of this.entries.values()) {
        if (entry.run && this.now() - entry.run.dueAt > TOO_LATE_MS) this.skip(entry, 'The computer was asleep or too busy, so the remaining actions were stopped.');
        if (entry.runtime.schedule?.status === 'armed' && this.now() >= entry.runtime.schedule.startAt) await this.activateSchedule(entry);
        const end = timerEnd(entry.config, entry.runtime);
        if (end !== null && end <= this.now() && !entry.runtime.fired) { ended.set(entry, end); this.finish(entry, end); }
      }
      if (before !== this.picture() || this.unsavedSince !== null && this.now() - this.unsavedSince >= SAVE_AGAIN_MS) await this.keep();
      // Of two timers that change the same screen at once, the one that ended last has the last word.
      for (const entry of [...this.entries.values()].sort((a, b) => (ended.get(a) ?? 0) - (ended.get(b) ?? 0))) await this.advance(entry);
    });
  }
  /** The timer has reached zero: its actions start now, or the reason why not is kept. */
  private finish(entry: Entry, end: number) {
    const { config, runtime } = entry, { acts, when, steps } = timerAfter(config);
    runtime.fired = runtime.finished = true;
    if (config.atZero !== 'overtime') { runtime.valueMs = 0; runtime.running = false; }
    if (!acts || runtime.actionsCancelled) return;
    // A date starts counting when it is chosen.
    if (config.mode === 'date' && end <= runtime.anchorMs) this.skip(entry, 'This time had already passed when it was chosen, so nothing was switched.');
    else if (this.now() - end > TOO_LATE_MS) this.skip(entry, 'This timer ended while the computer was asleep or too busy, so nothing was switched.');
    else if (when === 'on-screen' && !this.onScreen.has(runtime.channelId)) this.skip(entry, 'This timer was not on a screen when it ended, so nothing was switched.');
    else {
      entry.run = { steps, index: 0, dueAt: this.now(), tokens: {} };
      runtime.actionStatus = 'running'; runtime.actionMessage = 'Starting after-timer actions.';
    }
  }
  /** Drops what is still to come on every screen that someone else has changed meanwhile, and names them. */
  private takenOver(run: ActionRun) {
    return [...new Set(changesLeft(run).map(change => change.outputId))].flatMap(outputId => {
      const { name, token } = this.deps.place(outputId);
      if ((run.tokens[tokenKey(outputId)] ??= token) === token) return [];
      this.drop(run, outputId); return [name];
    });
  }
  /** A workflow has nothing to do with what failed before it, but nor does it start over someone's own change. */
  private drop(run: ActionRun, outputId: string | null, failed = false) {
    run.steps = run.steps.filter((step, index) => index < run.index || !isChange(step) || step.outputId !== outputId || failed && step.type === 'workflow');
  }
  /** Does all that is due, up to the next Wait. Screens are independent of each other: what fails on one, or was
   * taken over there, never keeps a change from another. */
  private async advance(entry: Entry) {
    const { runtime } = entry;
    while (entry.run) {
      const { run } = entry, others = this.takenOver(run);
      if (!changesLeft(run).length) {
        if (runtime.actionStatus === 'running') this.cancel(entry, `${others.join(' and ')} changed, so the remaining actions were stopped.`);
        delete entry.run; await this.keep(); return;
      }
      if (this.now() < run.dueAt) { if (others.length) await this.keep(); return; }
      const step = run.steps[run.index];
      runtime.actionIndex = run.index++;
      if (runtime.actionStatus === 'running') runtime.actionMessage = step.type === 'wait' ? `Waiting ${step.seconds} seconds…` : step.type === 'scene' ? 'Showing scene…' : step.type === 'workflow' ? 'Starting workflow…' : 'Showing presentation…';
      if (step.type === 'wait') { run.dueAt = this.now() + step.seconds * 1000; await this.keep(); continue; }
      // Journal before the external effect: a crash cannot replay a committed cue.
      await this.keep();
      const key = tokenKey(step.outputId), expected = run.tokens[key];
      try { run.tokens[key] = await this.deps.execute(step, expected, runtime.channelId); run.dueAt = this.now(); }
      catch (error) {
        // Someone who changed it in this very moment took it over. That is no failure.
        if (this.deps.place(step.outputId).token !== expected) continue;
        this.drop(run, step.outputId, true);
        if (runtime.actionStatus === 'running') { runtime.actionStatus = 'error'; runtime.actionFailed = step.id; runtime.actionMessage = this.reason(error); }
      }
      if (!changesLeft(run).length) {
        delete entry.run;
        if (runtime.actionStatus === 'running') { runtime.actionStatus = 'complete'; runtime.actionMessage = 'After-timer actions complete.'; }
      }
      await this.keep();
    }
  }
  async close() { this.closed = true; await this.chain; }
}
