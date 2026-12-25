<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue';
import { useIntervalFn, useNow } from '@vueuse/core';
import { useRemoteLinksStore } from '@/stores/remote-links';
import RemoteCards from './RemoteCards.vue';
import ShareRemoteDialog from './ShareRemoteDialog.vue';
import { useAsks } from './useAsks';
import './remote.css';

// One for every signed-in operator window: it keeps the links up to date and asks about new phones, whatever is open.
const store = useRemoteLinksStore();
store.start();
onUnmounted(store.stop);
// Someone may be waiting at the door, so a read that failed is done again also while the dialog is closed.
useIntervalFn(() => { if ((store.open || store.unread) && document.visibilityState === 'visible') void store.refresh(); }, 10_000);
const now = useNow({ interval: 15_000 }), asks = useAsks(now);

const spoken = ref('');
watch(asks, (list, before) => {
  const added = list.filter(ask => !before?.some(old => old.key === ask.key));
  if (added.length) spoken.value = `${added.map(ask => ask.spoken).join(' ')} Answer it in Share remote.`;
}, { immediate: true });
</script>

<template>
  <ShareRemoteDialog :asks="asks" :now="now.getTime()" />
  <RemoteCards :asks="asks" />
  <!-- A live region is read even while a dialog hides the rest of the page, as long as it was there before. -->
  <Teleport to="body"><p class="sr-only" aria-live="polite">{{ spoken }}</p></Teleport>
</template>
