/** Pure, shared clock calculations. Renderers extrapolate from station time;
 * no renderer owns a timer or fires its actions. */
export function defaultTimerConfig() {
  return { mode: 'countdown', durationMs: 600000, targetAt: new Date(Date.now() + 3600000).toISOString(),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', entry: 'continue', exit: 'run',
    atZero: 'hold', endMessage: "Welcome. We're glad you're here.", warning: false, style: 'minimal', font: 'modern',
    color: '#f0f0ed', background: '#101113', heading: 'Service begins in', subheading: "We're glad you're here.",
    showHeadings: true, actionsEnabled: false, actions: [] };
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
