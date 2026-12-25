<script setup lang="ts">
import { computed } from 'vue';
import { useRouter } from 'vue-router';
import { Notice } from '@/components/ui/notice';
import { navigateWorkspace } from '@/composables/useWorkspaceDock';
import { issueWords, type IssueAction } from '@/lib/remote/words';
import { useAccessStore } from '@/stores/access';
import { useRemoteLinksStore } from '@/stores/remote-links';
import { useLinkActions } from './useLinkActions';

const emit = defineEmits<{ local: [] }>();
const store = useRemoteLinksStore(), access = useAccessStore(), router = useRouter(), { startAgain } = useLinkActions();
const words = computed(() => { const issue = store.data?.service.issue; return issue ? issueWords[issue] : null; });
// The computer's own address belongs to a link, and not every station has one.
const action = computed(() => words.value?.action?.id === 'local' && !(store.data?.local && store.links.some(link => link.id === store.page)) ? undefined : words.value?.action);
const does: Record<IssueAction, () => void> = {
  local: () => emit('local'),
  plan: () => { access.proPrompt = 'remote'; },
  activation: () => void navigateWorkspace(() => router.push({ name: 'settings', query: { section: 'license' } })),
  'start-again': () => void startAgain(),
};
</script>

<template>
  <Notice v-if="words" tone="warning" :title="words.title" :message="words.message"><template v-if="action" #actions><button type="button" @click="does[action.id]()">{{ action.label }}</button></template></Notice>
</template>
