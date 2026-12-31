import { ref } from 'vue';
import { timerAfter } from '../../../shared/timers.js';
import type { TimerSnapshot, TimerState } from '../../../shared/timers';
import { changeWords, type TimerNames } from './timer-actions';

export interface TimerEndNotice { id: string; title: string; description: string }
/** The timer whose own page is open. That page says what happened, so no notice covers it. */
export const openTimer = ref<string | null>(null);

/** The action that failed, or the only one there was. Of several that did not run, none is singled out. */
function whatFailed({ config, runtime }: TimerSnapshot, names: TimerNames) {
  const changes = timerAfter(config).steps.filter(step => step.type !== 'wait');
  const change = changes.find(step => step.id === runtime.actionFailed) ?? (changes.length === 1 ? changes[0] : undefined);
  if (!change) return 'switch anything';
  const { where, to, workflow } = changeWords(change, names);
  return workflow ? `start ${where || 'its workflow'}` : where ? `switch ${where} ${to}`.trim() : 'switch a screen';
}

/** Tells an operator on any page when a timer ended and its actions could not run. What happened
 * before this page opened, or before the station restarted, is on the timer's own page only. */
export function createTimerEndNotices(names: () => TimerNames) {
  let previous: TimerState | null = null;
  return (next: TimerState): TimerEndNotice[] => {
    const before = previous;
    if (before?.epoch === next.epoch && next.revision < before.revision) return [];
    previous = next;
    if (!before || before.epoch !== next.epoch) return [];
    return next.timers.flatMap(timer => {
      const old = before.timers.find(item => item.channelId === timer.channelId)?.runtime, { runtime } = timer;
      if (!old || !['skipped', 'error'].includes(runtime.actionStatus)) return [];
      if (openTimer.value === timer.channelId || old.generation === runtime.generation && old.actionStatus === runtime.actionStatus) return [];
      return [{ id: `timer-end-${timer.channelId}`, title: `${timer.name} did not ${whatFailed(timer, names())}`, description: runtime.actionMessage }];
    });
  };
}
