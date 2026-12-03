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
  font: 'modern' | 'editorial' | 'mono';
  color: string;
  background: string;
  backgroundGradient?: string;
  heading: string;
  subheading: string;
  showHeadings: boolean;
  actionsEnabled: boolean;
  actions: TimerAction[];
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
  actionStatus: 'idle' | 'running' | 'complete' | 'cancelled' | 'error';
  actionIndex: number;
  actionMessage: string;
  schedule?: TimerScheduleRuntime;
}
export interface TimerSnapshot { channelId: string; name: string; config: TimerConfig; runtime: TimerRuntime; onProgram: boolean }
export interface TimerState { epoch: string; revision: number; serverNow: number; timers: TimerSnapshot[] }
export type TimerCommand = { type: 'start' | 'pause' | 'restart' | 'reset' | 'cancel-actions' | 'arm' | 'disarm' } | { type: 'adjust'; deltaMs: number };
export function defaultTimerConfig(): TimerConfig;
export function defaultTimerSchedule(): TimerSchedule;
export function timerScheduledStart(config: TimerConfig, now: number): number | null;
export function timerWaiting(config: TimerConfig, runtime: TimerRuntime): boolean;
export function timerWallTime(timestamp: number, timeZone: string): string;
/** Resolves a wall time only when it is unambiguous and exists in the given zone. */
export function timerWallTimeToInstant(value: string, timeZone: string): number | null;
export function timerValue(config: TimerConfig, runtime: TimerRuntime, now: number): number;
export function timerParts(config: TimerConfig, runtime: TimerRuntime, now: number): { value: string; label: string }[];
export function timerText(config: TimerConfig, runtime: TimerRuntime, now: number): string;
