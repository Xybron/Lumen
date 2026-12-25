<script setup lang="ts">
import { computed, nextTick, ref } from 'vue';
import { ChevronDown, WifiOff } from 'lucide-vue-next';
import type { RemoteLink, RemoteLocal } from '../../../../shared/remote-control';
import { Notice } from '@/components/ui/notice';
import { firewallWords, localIssueWords } from '@/lib/remote/local-words';
import { useRemoteLinksStore } from '@/stores/remote-links';
import RemoteLocalPhone from './RemoteLocalPhone.vue';

const props = defineProps<{ link: RemoteLink; local: RemoteLocal }>();
const store = useRemoteLinksStore(), platform = navigator.platform, firewall = firewallWords(platform);
const open = ref(false), busy = ref(false), root = ref<HTMLElement>();
const words = computed(() => props.local.issue ? localIssueWords(props.local.issue, platform) : null);
const summary = computed(() => words.value && props.local.issue !== 'not-set-up' ? words.value.title : props.local.on ? 'Phones on this network can open the link on this computer.' : props.local.issue ? 'For a building without internet.' : 'Set up. It works while a link is on.');
async function run(work: () => Promise<unknown>) { busy.value = true; await work(); busy.value = false; }
async function show() { open.value = true; await nextTick(); root.value?.scrollIntoView({ block: 'start' }); }
defineExpose({ show });
</script>

<template>
  <section ref="root" class="share-rule">
    <div class="share-rows"><button type="button" class="share-row" :aria-expanded="open" @click="open = !open"><WifiOff :size="15" aria-hidden="true" /><span class="share-row-copy"><strong>Connect without internet</strong><small>{{ summary }}</small></span><ChevronDown :size="15" class="share-local-arrow" :class="{ open }" aria-hidden="true" /></button></div>
    <div v-if="open" class="share-local">
      <template v-if="local.issue === 'not-set-up'">
        <p>Phones on your Wi-Fi, your network or this computer’s hotspot open the link on this computer itself. Each phone has to trust this computer once, which takes a few steps in its settings.</p>
        <p>{{ firewall.ask }}</p>
        <button v-if="local.canSetUp" type="button" class="dialog-action" :disabled="busy" @click="run(store.setUpLocal)">{{ busy ? 'Setting up…' : 'Set up on this computer' }}</button>
      </template>
      <Notice v-else-if="words" tone="warning" :title="words.title" :message="words.message"><template #actions><button v-if="local.canSetUp" type="button" :disabled="busy" @click="run(store.setUpLocal)">{{ busy ? 'Setting up…' : 'Set up again' }}</button><button v-else type="button" :disabled="busy" @click="run(store.check)">{{ busy ? 'Checking…' : 'Check again' }}</button></template></Notice>
      <RemoteLocalPhone v-else-if="local.on && link.state === 'on' && local.addresses.length" :link="link" :local="local" :firewall="firewall" />
      <p v-else>{{ link.state === 'on' ? 'Set up. It works while a link is on.' : 'Turn this link on first.' }}</p>
    </div>
  </section>
</template>

<style scoped>
.share-local { display: grid; gap: 12px; padding-top: 10px; color: var(--text-muted); font-size: 12px; line-height: 1.6; }
.share-local .dialog-action { justify-self: start; }
.share-local-arrow { transition: transform .15s; }
.share-local-arrow.open { transform: rotate(180deg); }
</style>
