import { z } from 'zod';
import { defaultTimerConfig, defaultTimerSchedule, timerAfter, withTimerAfter } from '../../shared/timers.js';
import { isBackgroundGradient } from '../../shared/backgrounds.js';
import { FONT_ID } from '../../shared/fonts.js';
const defaults = defaultTimerConfig();
const key = z.string().min(1).max(160);
const timeZone = z.string().max(100).refine(value => { try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; } }, 'Choose a valid time zone.');
const scheduleDefaults = defaultTimerSchedule();
export const TimerScheduleSchema = z.object({
  mode: z.enum(['manual', 'at', 'delay']).default('manual'), anchor: z.enum(['start', 'finish']).default('start'),
  at: z.string().datetime({ offset: true }).default(scheduleDefaults.at), timeZone: timeZone.default(scheduleDefaults.timeZone),
  delayMs: z.number().int().min(1000).max(31 * 86400000).default(300000),
  waiting: z.enum(['timer', 'message', 'hidden']).default('timer'), waitingMessage: z.string().max(160).default(scheduleDefaults.waitingMessage),
  takeOnStart: z.boolean().default(false),
}).strict();
// Never add a field or a type here. A Lumen before that would refuse the whole content file over it, so going back
// one version would leave a station without its channels. TimerAfterSchema has room: unknown keys there are dropped.
export const TimerActionSchema = z.discriminatedUnion('type', [
  z.object({ id: key, type: z.literal('scene'), sceneId: key }).strict(),
  z.object({ id: key, type: z.literal('presentation'), channelId: key }).strict(),
  z.object({ id: key, type: z.literal('wait'), seconds: z.number().int().min(1).max(3600) }).strict(),
]);
export const TimerAfterSchema = z.object({
  enabled: z.boolean(), when: z.enum(['always', 'on-screen']).default('always'), outputs: z.record(key, key).default({}), workflow: key.optional(),
});
export const TimerConfigSchema = z.object({
  mode: z.enum(['countdown', 'date', 'elapsed', 'clock']).default('countdown'),
  durationMs: z.number().int().min(1000).max(31 * 86400000).default(600000),
  targetAt: z.string().datetime({ offset: true }).default(defaults.targetAt),
  timeZone: z.string().max(100).refine(value => { try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; } }, 'Choose a valid time zone.').default(defaults.timeZone),
  entry: z.enum(['continue', 'restart']).default('continue'), exit: z.enum(['run', 'pause']).default('run'),
  atZero: z.enum(['hold', 'overtime', 'message']).default('hold'), endMessage: z.string().max(160).default(defaults.endMessage),
  warning: z.boolean().default(false), style: z.enum(['minimal', 'flip', 'digital']).default('minimal'),
  font: z.enum(['modern', 'editorial', 'mono']).default('modern'),
  fontFamily: z.string().regex(FONT_ID).optional(), fontWeight: z.number().int().min(100).max(900).optional(), headingFont: z.string().regex(FONT_ID).optional(),
  color: z.string().regex(/^#[\da-f]{6}$/i).default(defaults.color), background: z.string().regex(/^#[\da-f]{6}$/i).default(defaults.background),
  backgroundGradient: z.string().max(2000).refine(isBackgroundGradient, 'Choose a supported background gradient.').optional(),
  heading: z.string().max(100).default(defaults.heading), subheading: z.string().max(160).default(defaults.subheading), showHeadings: z.boolean().default(true),
  actionsEnabled: z.boolean().default(false), actions: z.array(TimerActionSchema).max(20).default([]),
  after: TimerAfterSchema.optional(),
  schedule: TimerScheduleSchema.optional(),
}).superRefine((value, ctx) => {
  if (new Set(value.actions.map(action => action.id)).size !== value.actions.length) ctx.addIssue({ code: 'custom', path: ['actions'], message: 'Action IDs must be unique.' });
  if (value.mode === 'date' && value.atZero === 'overtime') ctx.addIssue({ code: 'custom', path: ['atZero'], message: 'Date timers hold at zero or show a message.' });
  if (value.schedule?.mode !== 'manual' && value.schedule) {
    if (!['countdown', 'elapsed'].includes(value.mode)) ctx.addIssue({ code: 'custom', path: ['schedule'], message: 'Scheduled starts are for countdown and count-up timers.' });
    if (value.mode === 'elapsed' && value.schedule.anchor === 'finish') ctx.addIssue({ code: 'custom', path: ['schedule', 'anchor'], message: 'Count-up timers use a start time.' });
  }
// Screens of deleted actions are dropped.
}).transform(config => config.after ? withTimerAfter(config, timerAfter(config)) : config);
export const TimerCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.enum(['start', 'pause', 'restart', 'reset', 'cancel-actions', 'restore-actions', 'arm', 'disarm']) }).strict(),
  z.object({ type: z.literal('adjust'), deltaMs: z.number().int().min(-3600000).max(3600000) }).strict(),
]);
