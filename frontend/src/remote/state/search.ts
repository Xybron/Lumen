import { computed, onScopeDispose, ref, watch } from 'vue';
import type { RemoteQuestion } from '../../../../shared/remote-control.js';
import type { RemoteClient } from '../types';
import { useAnswer, type Answers } from './answers';

/** Searches once the person stops typing. The last results stay until new ones are there. */
export function useSearch(client: RemoteClient, answers: Answers, text: () => string, where: () => Omit<Extract<RemoteQuestion, { ask: 'search' }>, 'ask' | 'text'>, stamp?: () => string) {
  const typed = computed(() => text().trim()), settled = ref(typed.value);
  let timer: ReturnType<typeof setTimeout> | undefined;
  watch(typed, now => { clearTimeout(timer); if (!now) settled.value = ''; else timer = setTimeout(() => { settled.value = now; }, 220); });
  onScopeDispose(() => clearTimeout(timer));
  const answer = useAnswer<'search'>(client, answers, () => settled.value ? { ask: 'search', ...where(), text: settled.value } : null, stamp);
  return { ...answer, on: computed(() => !!typed.value), found: answer.value, busy: computed(() => answer.busy.value || typed.value !== settled.value) };
}
