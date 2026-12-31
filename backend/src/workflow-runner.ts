import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { atomicWriteJson } from './atomic.js';
import { ProductionError } from './production-store.js';
import { WorkflowFlowSchema } from './workflow-schema.js';
import { cardOf, placeOf, startOf } from '../../shared/workflows.js';
import { beginPath, beginTimes, holdPath, nextLines, passOver, pathNow, placesAhead, releasePath, takeLines, timesFromEnd, waitForEnd } from '../../shared/workflow-run.js';
import type { WorkflowStep } from '../../shared/workflow-run.js';
import type { CardVideo } from '../../shared/workflow-videos.js';
import type { ShowCard, VideoShowings, Workflow, WorkflowCommand, WorkflowPause, WorkflowRun } from '../../shared/workflows.js';

/** An automatic change that is later than this, because the computer slept, would only take people by surprise. */
const TOO_LATE_MS = 5000;
/** A video that has not begun by then is broken. */
const BEGIN_MS = 20_000;
/** A scene without a video never ends, so it gets this long. */
const NO_VIDEO_MS = 10_000;
/** A finished run is shown this long. One that Lumen was closed in can be continued this long. */
const DONE_MS = 20_000, OLD_MS = 3_600_000;
/** Saved at least this often, to know afterwards when Lumen was closed. */
const SAVE_MS = 30_000;

export interface RunnerDependencies {
  /** Program or a screen. `token` changes whenever anyone changes what it shows; `run` is the showing's id. */
  place(place: string): { token: string; run: string | null };
  /** Shows a card, if its screen still has this token, and gives the new one. With `fromMs` its video plays once, from there. */
  show(card: ShowCard, expected: string, fromMs: number | null): Promise<string>;
  /** Whether what it shows has a video that ends by itself, and one of its own or only one behind words. */
  ending(card: ShowCard): Promise<CardVideo>;
  fadeMusic(): void;
  /** What the engine last said, and when. Null while there is no engine to ask. */
  videos(): { at: number; showings: VideoShowings } | null;
  changed(): void;
  now?: () => number;
}
/** What only the station has to know of a run. */
interface Held {
  /** What each screen had when it was last looked at, or what the run put there. Anything else is someone else's. */
  tokens: Record<string, string>;
  /** Cards that are to be shown and are not yet. Lumen may be closed in the middle of it. */
  todo: string[];
  /** How far the video on each screen is, and since when it is loading. */
  reached: Record<string, number>; loading: Record<string, number>;
  /** Cards with words in front of their video. Those stay when it can't be played. */
  words: string[];
  /** Cards that were passed over since something could be shown. */
  failed: string[];
}
const nothing = (): Held => ({ tokens: {}, todo: [], reached: {}, loading: {}, words: [], failed: [] });

/** Runs one workflow at a time. The rules for moving on are in shared/workflow-run.js; here they meet the clock, the
 * screens and the people. Whoever changes a screen that the run still needs has the word: it waits for them then.
 * Commands and ticks come one after the other. A save that fails never holds a service up. */
export class WorkflowRunner {
  private run: WorkflowRun | null = null;
  private held = nothing();
  private chain: Promise<unknown> = Promise.resolve();
  private savedAt = 0;
  private unsaved = false;
  private closed = false;
  private now: () => number;
  constructor(private file: string, private deps: RunnerDependencies) { this.now = deps.now ?? Date.now; }

  /** Nothing switches by itself after a restart: a run that Lumen was closed in waits for someone to continue it. */
  async init() {
    try {
      const { version, savedAt, run, held } = JSON.parse(await fs.readFile(this.file, 'utf8'));
      if (version !== 1 || !run || run.state === 'done' || !(this.now() - savedAt < OLD_MS)) return;
      WorkflowFlowSchema.parse(run.flow); pathNow(run.path, run.flow); placesAhead(run.path, run.flow);
      if (run.state === 'running') { holdPath(run.path, savedAt); Object.assign(run, { state: 'paused', why: { kind: 'restart' }, still: {}, step: run.step + 1 }); }
      this.run = run; this.held = { ...nothing(), ...held };
    } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error('[workflows] The last run could not be read, so it is over:', (error as Error).message); }
  }
  snapshot(): WorkflowRun | null { return structuredClone(this.run); }
  private serial<T>(fn: () => Promise<T>) { const done = this.chain.then(fn); this.chain = done.catch(() => {}); return done; }

  /** From the start, or from one card. Another run ends with it: its screens keep what they show. */
  start(workflow: Workflow, names: Record<string, string>, from: { card?: string; timer?: string } = {}) {
    return this.serial(async () => {
      const { id: workflowId, name, cards, lines } = structuredClone(workflow), flow = { cards, lines }, now = this.now();
      const { path, cards: first } = beginPath(flow, from.card ?? startOf(flow).id, now);
      this.held = nothing();
      this.run = { id: `run_${randomUUID()}`, workflowId, name, state: 'running', why: null, step: 0, startedAt: now, endedAt: null, timer: from.timer ?? null, flow, names, path, still: {}, passed: null };
      this.others(this.run);
      await this.show(this.run, first); await this.keep();
    });
  }
  command(command: WorkflowCommand) {
    return this.serial(async () => {
      const { run } = this;
      if (!run || run.id !== command.run) throw new ProductionError(409, 'This workflow has already stopped.');
      if (command.type === 'stop') { this.run = null; this.held = nothing(); await this.keep(); return; }
      if (run.state === 'done') throw new ProductionError(409, 'This workflow has already ended.');
      if (command.type === 'next') {
        if (command.step !== run.step) throw new ProductionError(409, 'It moved on just now, so nothing was skipped.');
        const lines = nextLines(run.path, run.flow);
        if (!lines.length) throw new ProductionError(409, 'Nothing comes after this.');
        await this.goOn(run, lines);
      } else if (command.type === 'pause' && run.state === 'running') this.hold(run, null);
      else if (command.type === 'continue' && run.state === 'paused') await this.goOn(run);
      else return;
      await this.keep();
    });
  }
  /** For the clock, for every change of a screen, and for what the engine says about its videos. */
  tick() {
    return this.serial(async () => {
      const { run } = this;
      if (this.closed || !run) return;
      if (run.state === 'done') { if (this.now() - run.endedAt! >= DONE_MS) { this.run = null; await this.keep(); } return; }
      const { step } = run, picture = () => JSON.stringify([run.still, run.passed, run.path.waits]), before = picture();
      if (run.state === 'paused') this.listen(run);
      while (run.state === 'running') {
        const others = this.others(run);
        if (others.length) { this.hold(run, { kind: 'changed', places: others }); break; }
        const lines = this.due(run);
        if (!lines.length) break;
        await this.show(run, takeLines(run.path, run.flow, lines, this.now()));
      }
      if (run.step !== step || this.now() - this.savedAt >= SAVE_MS) await this.keep();
      else if (picture() !== before) this.deps.changed();
    });
  }

  /** The lines that are to be taken now, by the clock or by the end of a video. */
  private due(run: WorkflowRun): string[] {
    const now = this.now(), over = this.listen(run);
    if (run.state !== 'running') return [];
    if (over.length) return over;
    const { waits } = run.path, first = waits.filter(wait => wait.kind === 'after' && wait.at !== null && wait.at <= now).sort((a, b) => a.at! - b.at!)[0];
    if (!first) return [];
    if (now - first.at! > TOO_LATE_MS) { this.hold(run, { kind: 'late' }); return []; }
    this.forgive(run);
    return waits.filter(wait => wait.kind === 'after' && wait.card === first.card && wait.at === first.at).map(wait => wait.line);
  }
  /** Follows the videos that are waited for. Gives the lines that one of them brings now: it ended, or it can't be played.
   * A line with a time waits on from there, by the clock. */
  private listen(run: WorkflowRun): string[] {
    const { held } = this, now = this.now(), news = this.deps.videos(), lines: string[] = [];
    run.still = {};
    for (const id of new Set(run.path.waits.filter(wait => wait.kind === 'end').map(wait => wait.card))) {
      const card = cardOf(run.flow, id) as ShowCard, place = placeOf(card)!, waits = run.path.waits.filter(wait => wait.card === id && wait.kind === 'end');
      const said = news?.showings[place], video = said && said.run === this.deps.place(place).run ? said : null, state = video?.state ?? (news ? 'loading' : 'engine');
      for (const wait of waits) {
        const left = video && video.leftMs !== null ? video.leftMs + (wait.then ?? 0) : null, at = state === 'playing' && left !== null ? news!.at + left : null;
        if (left !== null) wait.total = video!.atMs + left;
        if (run.state !== 'running') { if (left !== null) wait.left = left; }
        // Reports come a little early or late. A countdown that jumps with each of them, or with the end itself, would only look broken.
        else if (state !== 'ended' && (at === null || wait.at === null || Math.abs(at - wait.at) > 250)) wait.at = at;
      }
      if (video) held.reached[place] = video.atMs;
      if (!video || state !== 'loading') delete held.loading[place];
      // While it stands still, the video goes on. What it brings waits until someone continues.
      if (run.state !== 'running') continue;
      if (state === 'loading' || state === 'paused' || state === 'engine') run.still[place] = state;
      if (state === 'ended') { this.forgive(run); beginTimes(run.path, id, now); lines.push(...waits.filter(wait => wait.kind === 'end').map(wait => wait.line)); }
      else if (state === 'error') lines.push(...this.broken(run, card, 'Its video could not be played.'));
      else if (state === 'none') {
        beginTimes(run.path, id, now);
        for (const wait of waits) if (wait.kind === 'end') {
          Object.assign(wait, { kind: 'after', at: now + NO_VIDEO_MS, total: NO_VIDEO_MS });
          run.passed = { card: id, message: 'It has no video, so it moves on after 10 seconds.' };
        }
      } else if (video && state === 'loading' && now - (held.loading[place] ??= now) > BEGIN_MS) lines.push(...this.broken(run, card, 'Its video did not start.'));
    }
    return lines;
  }
  /** Its video can't be played. Words stay as long as they were to, and without any the card is passed over. */
  private broken(run: WorkflowRun, card: ShowCard, message: string): string[] {
    if (!this.held.words.includes(card.id) || run.path.waits.some(wait => wait.card === card.id && wait.kind === 'end' && wait.then === undefined)) return this.fail(run, card, message);
    beginTimes(run.path, card.id, this.now()); run.passed = { card: card.id, message };
    return [];
  }
  /** Screens that someone else changed, and that this run still changes or waits for. */
  private others(run: WorkflowRun) {
    return [...placesAhead(run.path, run.flow)].filter(place => { const { token } = this.deps.place(place); return (this.held.tokens[place] ??= token) !== token; });
  }

  private hold(run: WorkflowRun, why: WorkflowPause) {
    holdPath(run.path, this.now()); run.step++;
    Object.assign(run, { state: 'paused', why, still: {} });
  }
  /** After a pause, or by hand with the lines of Next. A screen that was changed meanwhile gets its card again if that
   * is still waited for: a video goes on where it was, and a time where it stood. */
  private goOn(run: WorkflowRun, lines: string[] = []) {
    const { held } = this, now = this.now(), others = this.others(run);
    // Nobody who skips a card that can't be shown wants to see it fail once more.
    const todo = lines.length && run.why?.kind === 'stuck' ? [] : held.todo;
    releasePath(run.path, now); this.forgive(run); Object.assign(run, { state: 'running', why: null });
    const cards = takeLines(run.path, run.flow, lines, now, true), taken = new Set(cards.map(placeOf));
    for (const place of others) held.tokens[place] = this.deps.place(place).token;
    const again = run.flow.cards.filter((card): card is WorkflowStep => {
      const place = placeOf(card);
      if (!place) return card.kind === 'music' && todo.includes(card.id);
      return run.path.on[place] === card.id && !taken.has(place) && (todo.includes(card.id) || others.includes(place) && run.path.waits.some(wait => wait.card === card.id));
    });
    return this.show(run, cards, again);
  }

  /** Shows the cards that a line led to, and what follows those that can't be shown. `again`: they go on where they were. */
  private async show(run: WorkflowRun, cards: WorkflowStep[], again: WorkflowStep[] = []): Promise<void> {
    const { held } = this, passed: string[] = [];
    for (const card of cards) if (card.kind === 'show') {
      const place = placeOf(card)!; delete held.reached[place]; delete held.loading[place];
      await this.awaitEnd(run, card);
    }
    run.step++; held.todo = [...again, ...cards].map(card => card.id);
    // Written down before anything changes: after a crash nobody has to guess what was meant to be there.
    await this.keep();
    for (const card of [...again, ...cards]) {
      if (card.kind === 'music') this.deps.fadeMusic();
      else passed.push(...await this.carryOut(run, card));
      if (run.state !== 'running') return;
      held.todo = held.todo.filter(id => id !== card.id);
    }
    if (passed.length) await this.show(run, takeLines(run.path, run.flow, passed, this.now()));
    else if (!run.path.waits.length) Object.assign(run, { state: 'done', endedAt: this.now(), step: run.step + 1, still: {} });
  }
  /** The times on this card's lines begin when its video has ended, if it has one that ends. What is saved by now says that. */
  private async awaitEnd({ path, flow }: WorkflowRun, card: ShowCard) {
    const { held } = this, { id } = card;
    held.words = held.words.filter(other => other !== id);
    if (!path.waits.some(wait => wait.card === id && wait.kind === 'after')) return;
    const video = await this.deps.ending(card).catch(error => { console.error('[workflows] Nobody can say whether a video ends:', (error as Error).message); return null; });
    if (!timesFromEnd(flow, id, !!video)) return;
    waitForEnd(path, id);
    if (video === 'behind') held.words.push(id);
  }
  private async carryOut(run: WorkflowRun, card: ShowCard): Promise<string[]> {
    const { held } = this, place = placeOf(card)!, expected = held.tokens[place] ??= this.deps.place(place).token;
    // Shown again after its video has ended, it is its last picture, not the video from the beginning.
    const once = held.reached[place] !== undefined || run.path.waits.some(wait => wait.card === card.id && wait.kind === 'end');
    try { held.tokens[place] = await this.deps.show(card, expected, once ? held.reached[place] ?? 0 : null); return []; }
    catch (error) {
      if (this.deps.place(place).token === expected) return this.fail(run, card, this.reason(error));
      // Someone changed it in this very moment. That is no failure.
      this.hold(run, { kind: 'changed', places: [place] }); return [];
    }
  }
  /** A card that can't be shown is passed over, so that nobody looks at a black screen. If that only leads back to it,
   * the run stops there instead of going round and round. */
  private fail(run: WorkflowRun, card: ShowCard, message: string): string[] {
    const { held } = this;
    run.passed = { card: card.id, message };
    if (!held.failed.includes(card.id)) { held.failed.push(card.id); return passOver(run.path, run.flow, card.id); }
    held.todo = [card.id]; this.hold(run, { kind: 'stuck' }); return [];
  }
  /** Something could be shown, or someone took over: what failed before is history. */
  private forgive(run: WorkflowRun) { this.held.failed = []; run.passed = null; }
  private reason(error: unknown) {
    if (!(error as NodeJS.ErrnoException).syscall) return (error as Error).message;
    console.error('[workflows] A screen could not be saved:', (error as Error).message);
    return 'Lumen could not save the change.';
  }

  private async keep() {
    this.savedAt = this.now();
    try { await atomicWriteJson(this.file, { version: 1, savedAt: this.savedAt, run: this.run, held: this.held }); this.unsaved = false; }
    catch (error) { if (!this.unsaved) console.error('[workflows] The run could not be saved. It goes on without that:', (error as Error).message); this.unsaved = true; }
    this.deps.changed();
  }
  async close() {
    await this.serial(async () => { this.closed = true; if (this.run) await this.keep(); });
  }
}
