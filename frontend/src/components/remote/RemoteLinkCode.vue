<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { CircleCheck, Maximize2, Minimize2 } from 'lucide-vue-next';
import type { RemoteLink } from '../../../../shared/remote-control';
import { phoneName } from '@/lib/remote/words';
import { useRemoteLinksStore } from '@/stores/remote-links';
import RemoteQr from './RemoteQr.vue';
import { useServiceIssue } from './useServiceIssue';

const props = defineProps<{ link: RemoteLink }>(), emit = defineEmits<{ local: [] }>();
// A new link shows its code at once, with the notice above it out of view. So the code says as well when it leads nowhere.
const store = useRemoteLinksStore(), { words: issue, action, act } = useServiceIssue(() => emit('local'));
const big = ref(false), joined = ref(''), root = ref<HTMLElement>();
/** All of it has to be in view, or no camera reads it. */
async function resize() { big.value = !big.value; await nextTick(); root.value?.scrollIntoView({ block: big.value ? 'start' : 'nearest' }); }
let timer: ReturnType<typeof setTimeout> | undefined;
// The person holding the phone and the one at the computer both look here now.
watch(() => props.link.phones.filter(phone => phone.connected), (now, before) => {
  const phone = now.find(item => !before.some(old => old.id === item.id));
  if (!phone) return;
  joined.value = `${phoneName(phone)} is connected.`;
  clearTimeout(timer); timer = setTimeout(() => { joined.value = ''; }, 8000);
});
onBeforeUnmount(() => clearTimeout(timer));
const waiting = computed(() => store.data?.service.state === 'connecting' && !store.data.service.issue);
</script>

<template>
  <section ref="root" class="share-code" :class="{ big, shut: issue }" aria-label="Code for the link">
    <RemoteQr :url="link.url" :label="`QR code for ${link.name}`" :size="big ? 320 : 180" />
    <div class="share-code-copy">
      <p class="share-code-title">{{ issue ? 'This code doesn’t work right now' : 'Scan this with your phone’s camera' }}</p>
      <p aria-live="polite" class="share-code-status" :class="{ ready: joined }"><template v-if="joined"><CircleCheck :size="14" aria-hidden="true" />{{ joined }}</template><template v-else-if="issue">{{ issue.title }}. {{ issue.code }}</template><template v-else-if="waiting"><span class="share-code-late">Getting the link ready…</span></template><template v-else>The remote opens in the browser. There is no app to install.</template></p>
      <button v-if="issue && action" type="button" class="share-chip" @click="act">{{ action.label }}</button>
      <button v-else-if="!issue || big" type="button" class="share-chip" @click="resize"><component :is="big ? Minimize2 : Maximize2" :size="13" aria-hidden="true" />{{ big ? 'Make the code smaller' : 'Make the code bigger' }}</button>
    </div>
  </section>
</template>

<style scoped>
.share-code { display: flex; align-items: center; gap: 20px; }
.share-code.big { flex-direction: column; gap: 14px; text-align: center; }
.share-code :deep(.share-qr img) { transition: filter .2s, opacity .2s; }
.share-code.shut :deep(.share-qr) { background: var(--surface-3); }
.share-code.shut :deep(.share-qr img) { opacity: .18; filter: blur(3px); }
.share-code-copy { display: grid; flex: 1; justify-items: start; gap: 6px; min-width: 0; }
.big .share-code-copy { justify-items: center; }
.share-code-title { font-size: 13px; font-weight: 500; line-height: 1.5; text-wrap: balance; }
.share-code-status { min-height: 38px; color: var(--text-muted); font-size: 12px; line-height: 19px; text-wrap: pretty; }
.big .share-code-status { min-height: 19px; }
.share-code-status.ready { color: var(--status-ready); }
.share-code-status svg { display: inline; margin: -2px 6px 0 0; vertical-align: middle; }
.share-code-late { animation: share-late .2s 1s both; }
@keyframes share-late { from { opacity: 0; } }
@media (max-width: 430px) { .share-code { flex-direction: column; gap: 14px; text-align: center; } .share-code-copy { justify-items: center; } .share-code-status { min-height: 19px; } }
</style>
