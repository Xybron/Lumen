import { z } from 'zod';
import { defaultTimerConfig } from '../../shared/timers.js';
const defaults = defaultTimerConfig();
const key = z.string().min(1).max(160);
export const TimerActionSchema = z.discriminatedUnion('type', [
  z.object({ id: key, type: z.literal('scene'), sceneId: key }).strict(),
  z.object({ id: key, type: z.literal('presentation'), channelId: key }).strict(),
  z.object({ id: key, type: z.literal('wait'), seconds: z.number().int().min(1).max(3600) }).strict(),
]);
export const TimerConfigSchema = z.object({
  mode: z.enum(['countdown', 'date', 'elapsed', 'clock']).default('countdown'),
  durationMs: z.number().int().min(1000).max(31 * 86400000).default(600000),
  targetAt: z.string().datetime({ offset: true }).default(defaults.targetAt),
  timeZone: z.string().max(100).refine(value => { try { new Intl.DateTimeFormat('en', { timeZone: value }); return true; } catch { return false; } }, 'Choose a valid time zone.').default(defaults.timeZone),
  entry: z.enum(['continue', 'restart']).default('continue'), exit: z.enum(['run', 'pause']).default('run'),
  atZero: z.enum(['hold', 'overtime', 'message']).default('hold'), endMessage: z.string().max(160).default(defaults.endMessage),
  warning: z.boolean().default(false), style: z.enum(['minimal', 'flip', 'digital']).default('minimal'),
  font: z.enum(['modern', 'editorial', 'mono']).default('modern'),
  color: z.string().regex(/^#[\da-f]{6}$/i).default(defaults.color), background: z.string().regex(/^#[\da-f]{6}$/i).default(defaults.background),
  heading: z.string().max(100).default(defaults.heading), subheading: z.string().max(160).default(defaults.subheading), showHeadings: z.boolean().default(true),
  actionsEnabled: z.boolean().default(false), actions: z.array(TimerActionSchema).max(20).default([]),
}).superRefine((value, ctx) => {
  if (new Set(value.actions.map(action => action.id)).size !== value.actions.length) ctx.addIssue({ code: 'custom', path: ['actions'], message: 'Action IDs must be unique.' });
  if (value.mode === 'date' && value.atZero === 'overtime') ctx.addIssue({ code: 'custom', path: ['atZero'], message: 'Date timers hold at zero or show a message.' });
});
export const TimerCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.enum(['start', 'pause', 'restart', 'cancel-actions']) }).strict(),
  z.object({ type: z.literal('adjust'), deltaMs: z.number().int().min(-3600000).max(3600000) }).strict(),
]);
