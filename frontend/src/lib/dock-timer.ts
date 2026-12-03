import { timerText } from '../../../shared/timers.js';
import type { TimerSnapshot } from '../../../shared/timers';

/** Only the selected channel supplies this label; Program and other clocks never compete. */
export function dockTimerStatus(timer: TimerSnapshot | undefined, now: number) {
  if (!timer || !['countdown', 'elapsed'].includes(timer.config.mode)) return null;
  const { config, runtime } = timer;
  if (runtime.schedule?.status === 'armed') return { text: 'Scheduled', state: 'scheduled' };
  if (runtime.finished && !runtime.running) return null;
  // Older station snapshots predate started. A changed value is their best
  // indication of a paused timer; newer snapshots distinguish reset precisely.
  const started = runtime.started ?? runtime.valueMs !== (config.mode === 'elapsed' ? 0 : config.durationMs);
  if (!runtime.running && !started) return null;
  return { text: timerText(config, runtime, now), state: runtime.running ? 'running' : 'paused' };
}
