<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { Power, RefreshCw, Trash2 } from 'lucide-vue-next';
import type { RemoteLink } from '../../../../shared/remote-control';
import { Notice } from '@/components/ui/notice';
import { worksUntil } from '@/lib/remote/dates';
import { withChange } from '@/lib/remote/links-sync';
import { lastUsed } from '@/lib/remote/words';
import { useRemoteLinksStore } from '@/stores/remote-links';
import RemoteLinkCode from './RemoteLinkCode.vue';
import RemoteLinkFields from './RemoteLinkFields.vue';
import RemoteLinkFooter from './RemoteLinkFooter.vue';
import RemoteLocalAccess from './RemoteLocalAccess.vue';
import RemoteNotices from './RemoteNotices.vue';
import RemotePhones from './RemotePhones.vue';
import RemoteServiceNotice from './RemoteServiceNotice.vue';
import { useLinkActions } from './useLinkActions';

const props = defineProps<{ link: RemoteLink; now: number }>();
const store = useRemoteLinksStore(), { replace, remove } = useLinkActions();
/** What was chosen stays visible while the question about it is open. */
const shown = computed(() => store.question?.id === props.link.id && store.question.change ? withChange(props.link, store.question.change) : props.link);
const ends = computed(() => { const used = shown.value.endsAt === null && lastUsed(props.link, props.now); return worksUntil(shown.value, props.now) + (used ? ` ${used}.` : ''); });
const local = ref<InstanceType<typeof RemoteLocalAccess>>(), code = ref<HTMLElement>(), checking = ref(false);
/** Looking takes a second, and often nothing comes of it. */
async function check() { checking.value = true; await store.check(); checking.value = false; }
/** A new link or address is there to be scanned. */
async function showCode() {
  if (store.made !== props.link.id) return;
  await nextTick();
  code.value?.scrollIntoView({ block: 'center' });
  store.made = '';
}
onMounted(showCode);
watch(() => store.made, showCode);
</script>

<template>
  <div class="dialog-body share-page">
    <RemoteServiceNotice @local="local?.show()" />
    <RemoteLinkFields :link="shown" :ends="ends" @change="fields => store.change(link, fields)" />
    <div v-if="link.state === 'on' && link.url" ref="code" class="share-rule"><RemoteLinkCode :link="link" @local="local?.show()" /></div>
    <RemotePhones :link="link" :now="now" />
    <Notice v-if="store.data?.direct.issue === 'mac-permission'" tone="info" title="Phones here use the internet" message="Your Mac doesn’t let Lumen use the local network yet. In System Settings › Privacy & Security › Local Network, turn on Lumen. If it’s already on, turn it off and on again."><template #actions><button type="button" :disabled="checking" @click="check">{{ checking ? 'Checking…' : 'Check again' }}</button></template></Notice>
    <section class="share-rule"><div class="share-rows">
      <button v-if="link.state === 'on'" type="button" class="share-row" :aria-disabled="link.id in store.turning" @click="store.turn(link, false)"><Power :size="15" aria-hidden="true" /><span class="share-row-copy"><strong>{{ link.id in store.turning ? 'Turning off…' : 'Turn off link' }}</strong><small>You can turn it on again.</small></span></button>
      <button type="button" class="share-row" @click="replace(link)"><RefreshCw :size="15" aria-hidden="true" /><span class="share-row-copy"><strong>Replace link</strong><small>It gets a new address, and the old one stops working.</small></span></button>
      <button type="button" class="share-row" @click="remove(link)"><Trash2 :size="15" aria-hidden="true" /><span class="share-row-copy"><strong>Delete link</strong><small>For good, with its phones.</small></span></button>
    </div></section>
    <RemoteLocalAccess v-if="store.data?.local" ref="local" :link="link" :local="store.data.local" />
  </div>
  <RemoteNotices />
  <RemoteLinkFooter :link="link" :now="now" />
</template>
