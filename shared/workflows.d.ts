/** When a line moves on: at once, when its card's video ends, when someone presses Next, or after so many milliseconds. */
export type WorkflowWhen = 'now' | 'end' | 'next' | number;
export interface WorkflowLine { id: string; from: string; to: string; when: WorkflowWhen }
/** On a screen, a scene can also be FOLLOW_PROGRAM (timers.js): it shows what Program shows again. */
export type WorkflowShows = { type: 'scene'; sceneId: string } | { type: 'slide'; channelId: string; itemId: string };
interface OnCanvas { id: string; x: number; y: number }
/** What a screen shows. `outputId` null is Program. */
export interface ShowCard extends OnCanvas { kind: 'show'; shows: WorkflowShows; outputId: string | null }
/** The background music fades out. */
export interface MusicCard extends OnCanvas { kind: 'music'; does: 'fade-out' }
/** Exactly one in every workflow. Which timers start it is kept with the timers: see `timerAfter`. */
export interface StartCard extends OnCanvas { kind: 'start' }
export type WorkflowCard = StartCard | ShowCard | MusicCard;
export interface WorkflowFlow { cards: WorkflowCard[]; lines: WorkflowLine[] }
export interface WorkflowInput extends WorkflowFlow { name: string }
/** `rev` rises with every save, so that a window never writes over a change it has not seen. */
export interface Workflow extends WorkflowInput { id: string; rev: number }

export const WORKFLOW_LIMITS: Readonly<{ workflows: number; cards: number; lines: number; name: number; minMs: number; maxMs: number }>;
export const PROGRAM: 'program';
export function placeOf(card: WorkflowCard | undefined): string | null;
export function startOf(flow: WorkflowFlow): StartCard;
export function cardOf(flow: WorkflowFlow, id: string): WorkflowCard;
export function linesFrom(flow: WorkflowFlow, id: string | undefined): WorkflowLine[];
export function atOnce(flow: WorkflowFlow, cards: string[]): string[];
export function closesInstantLoop(flow: WorkflowFlow, line: Pick<WorkflowLine, 'from' | 'to'>): boolean;
export function hasInstantLoop(flow: WorkflowFlow): boolean;
export function clashes(flow: WorkflowFlow): Set<string>;
export function looseCards(flow: WorkflowFlow): Set<string>;
export function canStart(flow: WorkflowFlow): boolean;
export function onceRunId(unique: string, fromMs?: number): string;
export function onceRun(id: string | null | undefined): { fromMs: number } | null;

// ── Running ─────────────────────────────────────────────────────────────────
/** What the engine says about a showing whose videos play once. Several count together: the last to end. */
export interface VideoShowing {
  /** The showing's id, so that the end of an earlier one never counts. */
  run: string;
  /** none: there is no video in it. */
  state: 'loading' | 'playing' | 'paused' | 'ended' | 'error' | 'none';
  atMs: number;
  /** Null while its length isn't known. */
  leftMs: number | null;
}
/** By 'program' and the screens' ids. */
export type VideoShowings = Record<string, VideoShowing>;

/** Why a running one stands still. Null when someone pressed Pause. */
export type WorkflowPause = null
  /** Someone changed these screens, so they have the word. */
  | { kind: 'changed'; places: string[] }
  | { kind: 'restart' }
  /** The computer was asleep, or far too busy. */
  | { kind: 'late' }
  /** Nothing that comes next can be shown. */
  | { kind: 'stuck' };
export interface WorkflowRun {
  id: string; workflowId: string; name: string;
  state: 'running' | 'paused' | 'done';
  why: WorkflowPause;
  /** Rises with everything that happens. Whoever presses Next says which step they saw. */
  step: number;
  startedAt: number; endedAt: number | null;
  /** The timer that started it, by its channel's id. */
  timer: string | null;
  /** The workflow as it was when it started. Editing it meanwhile changes the next run. */
  flow: WorkflowFlow;
  /** What its cards were called then, by their ids. */
  names: Record<string, string>;
  path: import('./workflow-run.js').WorkflowPath;
  /** A video that is waited for and does not move, by its screen: not begun, stopped by someone, or no engine. */
  still: Record<string, 'loading' | 'paused' | 'engine'>;
  /** The last card that could not be shown, and why, in words for the operator. */
  passed: { card: string; message: string } | null;
}
/** Sent to everyone who is signed in. The workflows themselves are read again when `saved` changes. */
export interface WorkflowNews {
  epoch: string; revision: number; serverNow: number; saved: number; run: WorkflowRun | null;
  /** When the background music was last asked to fade out. The window that plays it does that. */
  music: number;
}
export interface WorkflowState extends WorkflowNews { workflows: Workflow[] }
export type WorkflowCommand =
  /** `step` is what the person saw. Someone else, or the workflow itself, may just have moved on. */
  | { type: 'next'; run: string; step: number }
  | { type: 'pause' | 'continue' | 'stop'; run: string };
