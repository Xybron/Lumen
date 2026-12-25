import { shallowReactive } from 'vue';

// A live button takes no second press: nothing until the answer is there, and then a short
// rest, because its label has just changed under the finger. One group for everything that
// changes the same thing, so Fade can't follow Cut while Cut is still on its way.

/** After a press that changed Program, and after one that changed a channel. */
export const REST_TAKE = 500, REST_SEND = 350;
/** When the pressed button starts to show that it is waiting. */
export const SLOW = 400;

export interface Waiting { button: string; slow: boolean }

export function createLocks(now: () => number = () => performance.now()) {
  const waiting = shallowReactive<Record<string, Waiting | undefined>>({}), until = new Map<string, number>();
  const open = (group: string) => !waiting[group] && now() >= Math.max(until.get(group) ?? 0, until.get('*') ?? 0);
  /** Never shortens a rest that is already running. '*' rests every group: the buttons moved or came back. */
  const rest = (group: string, ms: number) => { until.set(group, Math.max(until.get(group) ?? 0, now() + ms)); };
  return {
    open, rest,
    /** Reactive: which button of this group waits for its answer. */
    waiting: (group: string) => waiting[group] ?? null,
    /** Null when the press didn't count. `after` says how long the group rests once the answer is there. */
    async run<T>(group: string, button: string, act: () => Promise<T>, after: (answer: T) => number): Promise<T | null> {
      if (!open(group)) return null;
      waiting[group] = { button, slow: false };
      const slow = setTimeout(() => { waiting[group] = { button, slow: true }; }, SLOW);
      try {
        const answer = await act();
        rest(group, after(answer));
        return answer;
      } finally { clearTimeout(slow); waiting[group] = undefined; }
    },
  };
}
export type Locks = ReturnType<typeof createLocks>;
