/** Pure, shared clock calculations. Renderers extrapolate from station time;
 * no renderer owns a timer or fires its actions. */
export function defaultTimerSchedule() {
  return { mode: 'manual', anchor: 'start', at: new Date(Date.now() + 3600000).toISOString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', delayMs: 300000,
    waiting: 'timer', waitingMessage: 'We’re starting soon.', takeOnStart: false };
}
export function defaultTimerConfig() {
  return { mode: 'countdown', durationMs: 600000, targetAt: new Date(Date.now() + 3600000).toISOString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', entry: 'continue', exit: 'run',
    atZero: 'hold', endMessage: "Welcome. We're glad you're here.", warning: false, style: 'minimal', font: 'modern',
    color: '#f0f0ed', background: '#101113', heading: 'Service begins in', subheading: "We're glad you're here.",
    showHeadings: true, actionsEnabled: false, actions: [], schedule: defaultTimerSchedule() };
}
/** How long an automatic change is announced beforehand, with a way to cancel it. */
export const TIMER_WARNING_MS = 10000;
/** Chosen for a screen instead of a scene: it shows what Program shows again. */
export const FOLLOW_PROGRAM = 'follow-program';
/** What follows a timer. Everything asks here, because it is saved in two places. A Lumen up to 1.1.30 knows
 * only `actionsEnabled` and sends every action to Program, and it refuses the whole file over a field it does
 * not know inside an action. So each action's screen is kept beside them, in `after`, by the action's id, and
 * so is the workflow it starts. That one takes the screens over, so it always comes last. */
export function timerAfter(config) {
  const { enabled = config.actionsEnabled, when = 'always', outputs = {}, workflow } = config.after ?? {};
  const steps = config.actions.map(action => action.type === 'wait' ? { ...action } : { ...action, outputId: outputs[action.id] ?? null });
  if (workflow) steps.push({ id: 'workflow', type: 'workflow', workflowId: workflow, outputId: null });
  return { enabled, when, steps, acts: enabled && steps.some(step => step.type !== 'wait') };
}
/** The way back: `timerAfter`, changed, as it is saved. With a screen or a workflow in it, it stays off for a
 * Lumen that would show the stage's message on Program, or only half of what was meant. */
export function withTimerAfter(config, { enabled, when, steps }) {
  const workflow = steps.find(step => step.type === 'workflow')?.workflowId, actions = steps.filter(step => step.type !== 'workflow');
  const outputs = Object.fromEntries(actions.filter(step => step.outputId).map(step => [step.id, step.outputId]));
  return { ...config, actions: actions.map(({ outputId, ...action }) => action), actionsEnabled: enabled && !workflow && !Object.keys(outputs).length,
    after: { enabled, when, outputs, ...(workflow && { workflow }) } };
}
/** The first change among these steps, with everything up to the Wait after it: that all happens at once. */
export function nextChanges(steps, at = 0) {
  const isChange = step => step.type !== 'wait', first = steps.findIndex(isChange);
  if (first < 0) return null;
  for (const step of steps.slice(0, first)) at += step.seconds * 1000;
  const rest = steps.slice(first), end = rest.findIndex(step => !isChange(step));
  return { at, changes: end < 0 ? rest : rest.slice(0, end) };
}
/** The station time at which the timer reaches zero, or null while nothing leads there. */
export function timerEnd(config, runtime) {
  if (config.mode === 'date') return Date.parse(config.targetAt);
  return config.mode === 'countdown' && runtime.running ? runtime.anchorMs + runtime.valueMs : null;
}
/** Marks a change as a timer's, in the id each new showing of a scene gets. The saved forms of Program and the
 * screens have no other place for it that an older Lumen would accept. */
export const timerRunId = unique => `timer_${unique}`;
export const isTimerRun = id => !!id?.startsWith('timer_');
export function timerScheduledStart(config, now) {
  const schedule = config.schedule;
  if (!schedule || schedule.mode === 'manual' || !['countdown', 'elapsed'].includes(config.mode)) return null;
  if (schedule.mode === 'delay') return now + schedule.delayMs;
  return Date.parse(schedule.at) - (schedule.anchor === 'finish' && config.mode === 'countdown' ? config.durationMs : 0);
}
export function timerWaiting(config, runtime) {
  return ['countdown', 'elapsed'].includes(config.mode) && config.schedule?.mode !== 'manual' && !!config.schedule
    && !runtime.started && !runtime.running && !runtime.finished;
}
export function timerWallTime(timestamp, timeZone) {
  if (!Number.isFinite(timestamp)) return '';
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(timestamp);
  const get = type => parts.find(part => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}:${get('second')}`;
}
export function timerWallTimeToInstant(value, timeZone) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(value)) return null;
  const normalized = value.length === 16 ? `${value}:00` : value;
  const nominal = Date.parse(`${normalized}Z`);
  if (!Number.isFinite(nominal)) return null;
  // Probe either side of a zone transition. This rejects both missing spring
  // times and ambiguous autumn times instead of silently picking an hour.
  const offsets = new Set([-36, -12, 0, 12, 36].map(hours => {
    const sample = nominal + hours * 3600000;
    return Date.parse(`${timerWallTime(sample, timeZone)}Z`) - sample;
  }));
  const candidates = [...offsets].map(offset => nominal - offset).filter(at => timerWallTime(at, timeZone) === normalized);
  return candidates.length === 1 ? candidates[0] : null;
}
export function timerValue(config, runtime, now) {
  if (config.mode === 'clock') return now;
  if (config.mode === 'date') return Math.max(0, Date.parse(config.targetAt) - now);
  const elapsed = runtime.running ? Math.max(0, now - runtime.anchorMs) : 0;
  const value = runtime.valueMs + (config.mode === 'elapsed' ? elapsed : -elapsed);
  return config.mode === 'countdown' && config.atZero !== 'overtime' ? Math.max(0, value) : value;
}
export function timerParts(config, runtime, now) {
  if (config.mode === 'clock') {
    const parts = new Intl.DateTimeFormat('en-GB', { timeZone: config.timeZone, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now);
    return ['hour', 'minute', 'second'].map((type, i) => ({ value: parts.find(p => p.type === type)?.value || '00', label: ['Hours', 'Minutes', 'Seconds'][i] }));
  }
  const value = timerValue(config, runtime, now), seconds = config.mode === 'elapsed' ? Math.floor(Math.abs(value) / 1000) : Math.ceil(Math.abs(value) / 1000);
  const parts = [];
  if (config.mode === 'date') parts.push({ value: Math.floor(seconds / 86400), label: 'Days' });
  if (config.mode === 'date' || seconds >= 3600) parts.push({ value: config.mode === 'date' ? Math.floor(seconds / 3600) % 24 : Math.floor(seconds / 3600), label: 'Hours' });
  parts.push({ value: Math.floor(seconds / 60) % 60, label: 'Minutes' }, { value: seconds % 60, label: 'Seconds' });
  return parts.map((p, i) => ({ value: (i === 0 && value < 0 ? '+' : '') + String(p.value).padStart(2, '0'), label: p.label }));
}
export function timerText(config, runtime, now) { return timerParts(config, runtime, now).map(p => p.value).join(':'); }
