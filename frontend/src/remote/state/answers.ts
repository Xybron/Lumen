import { computed, ref, shallowRef, watch } from 'vue';
import type { RemoteAnswers, RemoteQuestion } from '../../../../shared/remote-control.js';
import type { RemoteClient } from '../types';

type Question<K extends RemoteQuestion['ask']> = Extract<RemoteQuestion, { ask: K }>;

/** What the station answered in this visit, so a chapter or song opens at once the second time. */
export function createAnswers(client: RemoteClient) {
  const known = new Map<string, Promise<unknown>>();
  return {
    /** `stamp` changes when the station's lists do; then the same question is asked again. */
    get<K extends RemoteQuestion['ask']>(question: Question<K>, stamp = ''): Promise<RemoteAnswers[K]> {
      const key = JSON.stringify([question, stamp]);
      if (known.size > 80) known.clear();
      if (!known.has(key)) { const answer = client.ask(question); known.set(key, answer); answer.catch(() => known.delete(key)); }
      return known.get(key) as Promise<RemoteAnswers[K]>;
    },
  };
}
export type Answers = ReturnType<typeof createAnswers>;

/** Follows a question that changes. One is on its way at a time, and only the newest one counts.
 * The last answer stays until the next is there; `fresh` says whether it belongs to the question now.
 * A new `stamp` alone asks again in the background: a list never goes away because someone edits it. */
export function useAnswer<K extends RemoteQuestion['ask']>(client: RemoteClient, answers: Answers, question: () => Question<K> | null, stamp: () => string = () => '') {
  const value = shallowRef<RemoteAnswers[K] | null>(null), answered = ref(''), problem = ref(''), busy = ref(false);
  const about = computed(() => { const now = question(); return now ? JSON.stringify(now) : ''; }), key = computed(() => about.value && `${about.value} ${stamp()}`);
  async function load() {
    if (busy.value) return;
    busy.value = true;
    for (let asked = ''; asked !== key.value || !asked;) {
      const now = question(), wanted = about.value; asked = key.value; problem.value = '';
      if (!now) { value.value = null; answered.value = ''; break; }
      try { const answer = await answers.get(now, stamp()); if (asked === key.value) { value.value = answer; answered.value = wanted; } }
      catch (error) {
        if (asked !== key.value) continue;
        problem.value = (error as Error).message;
        if (answered.value !== wanted) { value.value = null; answered.value = ''; } // The words above the list have changed: the old one would be wrong below them.
      }
    }
    busy.value = false;
  }
  watch(key, load, { immediate: true });
  watch(() => client.connection, now => { if (now === 'on' && problem.value) void load(); });
  return { value, problem, busy, again: load, fresh: computed(() => !!about.value && answered.value === about.value) };
}
