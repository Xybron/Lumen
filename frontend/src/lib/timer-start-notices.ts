import type { TimerSnapshot, TimerState } from '../../../shared/timers';

export interface TimerStartNotice { id: string; title: string; description: string; warning: boolean }

function description(timer: TimerSnapshot) {
  const automaticProgram = timer.runtime.schedule?.status === 'started' && timer.config.schedule?.takeOnStart;
  if (automaticProgram && timer.runtime.schedule?.message) return { description: timer.runtime.schedule.message, warning: !timer.onProgram };
  return { description: timer.onProgram ? 'Now on Program.' : automaticProgram ? 'Sending to Program…' : timer.config.mode === 'elapsed' ? 'Count-up is running.' : 'Countdown is running.', warning: false };
}

/** Observe starts once per operator session. Initial/recovered clocks are not new starts. */
export function createTimerStartNotices() {
  let previous: TimerState | null = null;
  const active = new Map<string, { generation: number; anchor: number; expires: number; title: string; signature: string }>();
  return (next: TimerState): TimerStartNotice[] => {
    const before = previous;
    if (before?.epoch === next.epoch && (next.revision < before.revision || next.revision === before.revision && next.serverNow < before.serverNow)) return [];
    previous = next;
    if (!before || before.epoch !== next.epoch) { active.clear(); return []; }
    const notices: TimerStartNotice[] = [];
    for (const timer of next.timers) {
      const old = before.timers.find(item => item.channelId === timer.channelId), runtime = timer.runtime;
      const age = next.serverNow - runtime.anchorMs;
      if (old && !old.runtime.running && runtime.running && ['countdown', 'elapsed'].includes(timer.config.mode) && runtime.schedule?.status !== 'missed' && age >= 0 && age <= 10000) {
        const resumed = old.runtime.started && !old.runtime.finished && old.runtime.generation === runtime.generation;
        active.set(timer.channelId, { generation: runtime.generation, anchor: runtime.anchorMs, expires: next.serverNow + 6000, title: `${timer.name} ${resumed ? 'resumed' : 'started'}`, signature: '' });
      }
      const notice = active.get(timer.channelId);
      if (!notice) continue;
      if (!runtime.running || notice.generation !== runtime.generation || notice.anchor !== runtime.anchorMs || next.serverNow > notice.expires) { active.delete(timer.channelId); continue; }
      const detail = description(timer), signature = JSON.stringify(detail);
      if (signature === notice.signature) continue;
      notice.signature = signature;
      // The same Sonner id updates the first notice when the Program take completes.
      notices.push({ id: `timer-start-${timer.channelId}`, title: notice.title, ...detail });
    }
    for (const id of active.keys()) if (!next.timers.some(timer => timer.channelId === id)) active.delete(id);
    return notices;
  };
}
