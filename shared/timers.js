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
