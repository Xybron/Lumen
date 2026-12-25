<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { Notice } from '@/components/ui/notice';
import type { RemoteKeep } from '../../../../shared/remote-control';
import { useRemoteLinksStore } from '@/stores/remote-links';

// Outside the part that scrolls, so nobody misses that a change didn't work or needs an answer.
const store = useRemoteLinksStore();
const box = ref<HTMLElement>();
const question = computed(() => {
  const { phones, change } = store.question ?? { phones: 0 };
  return phones ? `${change ? '' : 'The old link stops working. '}${phones} phone${phones === 1 ? '' : 's'} came in without being asked. ${phones === 1 ? 'Keep it, or remove it?' : 'Keep them, or remove them?'}` : '';
});
let from: Element | null = null;
/** The question takes the keyboard, because it came from what was just chosen, and gives it back there. */
watch(question, async (text, before) => {
  if (text && !before) from = document.activeElement;
  await nextTick();
  if (text) box.value?.focus(); else if (from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true });
});
function answer(keep: RemoteKeep) {
  const asked = store.question, link = store.links.find(item => item.id === asked?.id);
  if (link) void (asked?.change ? store.change(link, asked.change, keep) : store.replace(link, keep));
}
</script>

<template>
  <div v-if="question || store.notice || store.unread && store.data" class="share-notices">
    <div v-if="question" ref="box" role="group" :aria-label="question" tabindex="-1">
      <Notice tone="warning" :message="question"><template #actions><button type="button" @click="answer('keep')">{{ store.question?.phones === 1 ? 'Keep it' : 'Keep them' }}</button><button type="button" @click="answer('remove')">{{ store.question?.phones === 1 ? 'Remove it' : 'Remove them' }}</button><button type="button" @click="store.question = null">Cancel</button></template></Notice>
    </div>
    <Notice v-if="store.notice" :tone="store.notice.tone" :message="store.notice.message" />
    <Notice v-else-if="store.unread" tone="warning" title="This may be out of date" :message="store.unread"><template #actions><button type="button" @click="store.refresh()">Try again</button></template></Notice>
  </div>
</template>

<style scoped>
/* One piece with the buttons below, when there are any. */
.share-notices { display: grid; flex-shrink: 0; gap: 8px; padding: 14px 24px; border-top: 1px solid var(--border-hair); background: rgba(255, 255, 255, .018); }
.share-notices:has(+ .dialog-actions) { padding-bottom: 0; }
.share-notices + :deep(.dialog-actions) { border-top: 0; }
.share-notices > div:focus { outline: none; }
@media (max-width: 540px) { .share-notices { padding-inline: 18px; } }
</style>
