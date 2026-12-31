export type TimerMode = 'countdown' | 'date' | 'elapsed' | 'clock';
export interface TimerSchedule {
  mode: 'manual' | 'at' | 'delay';
  anchor: 'start' | 'finish';
  at: string;
  timeZone: string;
  delayMs: number;
  waiting: 'timer' | 'message' | 'hidden';
  waitingMessage: string;
  takeOnStart: boolean;
}
export interface TimerScheduleRuntime {
  status: 'armed' | 'started' | 'cancelled' | 'missed';
  startAt: number;
  armedAt: number;
  message: string;
}
export type TimerAction = { id: string; type: 'scene'; sceneId: string } | { id: string; type: 'presentation'; channelId: string } | { id: string; type: 'wait'; seconds: number };
/** An automatic change of Program (`outputId` null) or of one screen, or a workflow that begins. */
export type TimerChange = Exclude<TimerAction, { type: 'wait' }> & { outputId: string | null } | { id: string; type: 'workflow'; workflowId: string; outputId: null };
export type TimerStep = TimerChange | Extract<TimerAction, { type: 'wait' }>;
/** What belongs to a timer's actions without being inside them: see `timerAfter`, which reads it. */
export interface TimerAfter {
  enabled: boolean;
  /** `on-screen`: only while the timer is on Program or another screen as it ends. */
  when: 'always' | 'on-screen';
  /** The screen an action changes, by the action's id. An action that is not here changes Program. */
  outputs: Record<string, string>;
  /** The workflow that starts after them. */
  workflow?: string;
}
export interface TimerConfig {
  mode: TimerMode;
  durationMs: number;
  targetAt: string;
  timeZone: string;
  entry: 'continue' | 'restart';
  exit: 'run' | 'pause';
  atZero: 'hold' | 'overtime' | 'message';
  endMessage: string;
  warning: boolean;
  style: 'minimal' | 'flip' | 'digital';
  /** What a Lumen up to 1.1.31 shows. Ask `timerFont` (lib/timer-render) instead. */
  font: 'modern' | 'editorial' | 'mono';
  fontFamily?: string;
  fontWeight?: number;
  /** The heading and the line under the timer. */
  headingFont?: string;
  color: string;
  background: string;
  backgroundGradient?: string;
  heading: string;
  subheading: string;
  showHeadings: boolean;
  /** What a Lumen up to 1.1.30 may run. Ask `timerAfter` instead. */
  actionsEnabled: boolean;
  actions: TimerAction[];
  after?: TimerAfter;
  schedule?: TimerSchedule;
}
export interface TimerRuntime {
  channelId: string;
  generation: number;
  running: boolean;
  started?: boolean;
  valueMs: number;
  anchorMs: number;
  finished: boolean;
  fired: boolean;
  /** `skipped`: the timer ended, but its actions could not run then. `actionMessage` says why. */
  actionStatus: 'idle' | 'running' | 'complete' | 'cancelled' | 'error' | 'skipped';
  actionIndex: number;
  actionMessage: string;
  /** The operator cancelled this run's actions before the timer ended. The next run has them again. */
  actionsCancelled?: true;
  /** The first action that could not change its screen, by its id. `actionMessage` says why. */
  actionFailed?: string;
  schedule?: TimerScheduleRuntime;
}
/** The next automatic change, with everything else that changes in the same moment. */
export interface TimerNext { at: number; changes: TimerChange[] }
export interface TimerSnapshot {
  channelId: string;
  name: string;
  config: TimerConfig;
  runtime: TimerRuntime;
  onProgram: boolean;
  /** On Program, or on a screen that shows a scene of its own and is not blanked. */
  onScreen: boolean;
  /** Null while nothing is going to change by itself. `at` is station time. */
  next: TimerNext | null;
}
export interface TimerState { epoch: string; revision: number; serverNow: number; timers: TimerSnapshot[] }
export type TimerCommand = { type: 'start' | 'pause' | 'restart' | 'reset' | 'cancel-actions' | 'restore-actions' | 'arm' | 'disarm' } | { type: 'adjust'; deltaMs: number };
export function defaultTimerConfig(): TimerConfig;
export function defaultTimerSchedule(): TimerSchedule;
export const TIMER_WARNING_MS: number;
export const FOLLOW_PROGRAM: string;
type StoredAfter = Pick<TimerConfig, 'actionsEnabled' | 'actions' | 'after'>;
export function timerAfter(config: StoredAfter): {
  enabled: boolean;
  when: TimerAfter['when'];
  steps: TimerStep[];
  /** Switched on, with something to change. */
  acts: boolean;
};
export function withTimerAfter<T extends StoredAfter>(config: T, after: { enabled: boolean; when: TimerAfter['when']; steps: TimerStep[] }): T;
/** `at` is when the steps begin. Null when they change nothing. */
export function nextChanges(steps: TimerStep[], at?: number): TimerNext | null;
export function timerEnd(config: TimerConfig, runtime: Pick<TimerRuntime, 'running' | 'anchorMs' | 'valueMs'>): number | null;
export function timerRunId(unique: string): string;
export function isTimerRun(id: string | undefined): boolean;
export function timerScheduledStart(config: TimerConfig, now: number): number | null;
export function timerWaiting(config: TimerConfig, runtime: TimerRuntime): boolean;
export function timerWallTime(timestamp: number, timeZone: string): string;
/** Resolves a wall time only when it is unambiguous and exists in the given zone. */
export function timerWallTimeToInstant(value: string, timeZone: string): number | null;
export function timerValue(config: TimerConfig, runtime: TimerRuntime, now: number): number;
export function timerParts(config: TimerConfig, runtime: TimerRuntime, now: number): { value: string; label: string }[];
export function timerText(config: TimerConfig, runtime: TimerRuntime, now: number): string;
