export type TimerMode = 'countdown' | 'date' | 'elapsed' | 'clock';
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
  heading: string;
  subheading: string;
  showHeadings: boolean;
  actionsEnabled: boolean;
  actions: TimerAction[];
}
export interface TimerRuntime {
  channelId: string;
  generation: number;
  running: boolean;
  valueMs: number;
  anchorMs: number;
  finished: boolean;
  fired: boolean;
  actionStatus: 'idle' | 'running' | 'complete' | 'cancelled' | 'error';
  actionIndex: number;
  actionMessage: string;
}
export interface TimerSnapshot { channelId: string; name: string; config: TimerConfig; runtime: TimerRuntime; onProgram: boolean }
export interface TimerState { epoch: string; revision: number; serverNow: number; timers: TimerSnapshot[] }
export type TimerCommand = { type: 'start' | 'pause' | 'restart' | 'cancel-actions' } | { type: 'adjust'; deltaMs: number };
export function defaultTimerConfig(): TimerConfig;
export function timerValue(config: TimerConfig, runtime: TimerRuntime, now: number): number;
export function timerParts(config: TimerConfig, runtime: TimerRuntime, now: number): { value: string; label: string }[];
export function timerText(config: TimerConfig, runtime: TimerRuntime, now: number): string;
