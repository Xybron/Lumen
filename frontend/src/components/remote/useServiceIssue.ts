import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { navigateWorkspace } from '@/composables/useWorkspaceDock';
import { issueWords, type IssueAction } from '@/lib/remote/words';
import { useAccessStore } from '@/stores/access';
import { useRemoteLinksStore } from '@/stores/remote-links';
import { useLinkActions } from './useLinkActions';

/** Why phones can't join now, and what the person can do about it. `local` shows this computer's own address. */
export function useServiceIssue(local: () => void) {
  const store = useRemoteLinksStore(), access = useAccessStore(), router = useRouter(), { startAgain } = useLinkActions();
  const words = computed(() => { const issue = store.data?.service.issue; return issue ? issueWords[issue] : null; });
  // The computer's own address belongs to a link, and not every station has one.
  const action = computed(() => words.value?.action?.id === 'local' && !(store.data?.local && store.links.some(link => link.id === store.page)) ? undefined : words.value?.action);
  const does: Record<IssueAction, () => void> = {
    local,
    plan: () => { access.proPrompt = 'remote'; },
    activation: () => void navigateWorkspace(() => router.push({ name: 'settings', query: { section: 'license' } })),
    'start-again': () => void startAgain(),
  };
  return { words, action, act: () => { if (action.value) does[action.value.id](); } };
}
