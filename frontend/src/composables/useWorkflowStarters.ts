import { computed } from 'vue';
import { defaultTimerConfig, timerAfter, timerEnd, withTimerAfter } from '../../../shared/timers.js';
import type { TimerConfig, TimerStep } from '../../../shared/timers';
import { useTimers } from '@/lib/timer-client';
import { useContentStore } from '@/stores/content';

export const endsByItself = ({ mode }: Pick<TimerConfig, 'mode'>) => mode === 'countdown' || mode === 'date';
const startedBy = (steps: readonly TimerStep[]) => steps.find((step): step is Extract<TimerStep, { type: 'workflow' }> => step.type === 'workflow')?.workflowId ?? null;

/** Which timers start which workflow. Only the timers keep that, so both pages always agree. */
export function useWorkflowStarters() {
  const content = useContentStore(), timers = useTimers();
  const all = computed(() => content.channels.filter(({ kind }) => kind === 'timer').map(({ id, name, timer = defaultTimerConfig() }) => {
    const after = timerAfter(timer);
    return { id, name, ends: endsByItself(timer), workflowId: startedBy(after.steps), on: after.enabled };
  }));
  /** When a timer that is running reaches its end. */
  function endOf(id: string) {
    const timer = timers.snapshot.value?.timers.find(timer => timer.channelId === id);
    return timer?.runtime.running && !timer.runtime.finished ? timerEnd(timer.config, timer.runtime) : null;
  }
  /** Lets a timer start this workflow, or no workflow any more. Its other actions stay. */
  async function set(id: string, workflowId: string | null) {
    let woken = 0;
    const saved = await content.save(document => {
      const channel = document.channels.find(channel => channel.id === id);
      if (!channel) return;
      const config = channel.timer ?? defaultTimerConfig(), after = timerAfter(config), rest = after.steps.filter(step => step.type !== 'workflow');
      if (workflowId && !after.enabled) woken = rest.length;
      const steps: TimerStep[] = workflowId ? [...rest, { id: 'workflow', type: 'workflow', workflowId, outputId: null }] : rest;
      channel.timer = withTimerAfter(config, { ...after, steps, enabled: workflowId ? true : after.enabled && rest.length > 0 });
    });
    if (saved) await timers.refresh();
    return { saved, /** Actions that were switched off, and run again now. */ woken };
  }
  return { all, of: (workflowId: string) => all.value.filter(timer => timer.workflowId === workflowId), endOf, set, now: timers.now };
}
export type WorkflowStarters = ReturnType<typeof useWorkflowStarters>;
