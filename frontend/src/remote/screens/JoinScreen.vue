<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { CircleAlert, CloudOff, Hourglass, Link2Off, RefreshCw, UsersRound, UserRoundX, WifiOff } from 'lucide-vue-next';
import ChurchMark from '../components/ChurchMark.vue';
import CopyLink from '../components/CopyLink.vue';
import LumenMark from '../components/LumenMark.vue';
import StatePage from '../components/StatePage.vue';
import { betterBrowser } from '../state/browser';
import { useClock } from '../state/clock';
import type { RemoteClient } from '../types';
import { pageFor, words } from '../words';
import JoinForms from './JoinForms.vue';

/** Everything before joining, and after it ends. */
const props = defineProps<{ client: RemoteClient }>();
const now = useClock(), stage = computed(() => props.client.stage), name = ref(props.client.me?.name ?? ''), address = ref('');
const asks = computed(() => stage.value.at === 'name' || stage.value.at === 'email' || stage.value.at === 'code');
const page = computed(() => pageFor(stage.value, props.client.title?.link ?? '', name.value.trim() || props.client.me?.name || '', now.value));
const icon = computed(() => {
  switch (stage.value.at) {
    case 'link': return Link2Off;
    case 'away': return stage.value.who === 'phone' ? WifiOff : CloudOff;
    case 'approval': return Hourglass;
    case 'browser': return CircleAlert;
    case 'refused': return { ended: Link2Off, expired: Link2Off, released: Link2Off, removed: UserRoundX, declined: UserRoundX, unanswered: Hourglass, full: UsersRound, 'slow-down': UsersRound, version: RefreshCw }[stage.value.reason];
  }
});
// Most connections are there before anyone could read a word about it.
const patient = ref(false);
let timer: ReturnType<typeof setTimeout> | undefined;
watch(() => stage.value.at === 'connecting' || stage.value.at === 'in', waiting => { clearTimeout(timer); patient.value = false; if (waiting) timer = setTimeout(() => { patient.value = true; }, 400); }, { immediate: true });
onBeforeUnmount(() => clearTimeout(timer));
const waits = computed(() => stage.value.at === 'connecting' || stage.value.at === 'in'), left = computed(() => Math.ceil(((page.value.button?.wait ?? 0) - now.value) / 1000));
function act() { const does = page.value.button!.does; if (does === 'retry') props.client.retry(); else if (does === 'again') props.client.again(); else location.reload(); }
const better = betterBrowser(navigator.userAgent), leave = () => props.client.leave();
</script>

<template>
  <main class="join">
    <header class="join-top"><ChurchMark v-if="client.title?.logo" :logo="client.title.logo" /><LumenMark v-else /><p v-if="client.title && !waits"><b dir="auto">{{ client.title.link }}</b><span dir="auto">{{ client.title.station }}</span></p></header>
    <div class="join-body" aria-live="polite"><!-- Except the seconds that count down on a button. -->
      <JoinForms v-if="asks" v-model:name="name" v-model:address="address" :client="client" />
      <StatePage v-else-if="waits" :title="patient ? page.title : ''" :text="patient ? page.text : ''"><i class="ring large" :class="{ patient }" /></StatePage>
      <StatePage v-else :icon="icon" :title="page.title" :text="page.text" :more="page.more">
        <template v-if="stage.at === 'approval'"><p class="number"><b>{{ stage.number }}</b><span>{{ words.sameNumber }}</span></p><button type="button" class="btn" @click="leave">{{ words.cancel }}</button></template>
        <CopyLink v-else-if="page.button?.does === 'copy'" />
        <button v-else-if="page.button" type="button" class="btn main" aria-live="off" :disabled="left > 0" @click="act">{{ left > 0 ? words.soon(page.button.label, left) : page.button.label }}</button>
      </StatePage>
    </div>
    <footer v-if="better && stage.at !== 'browser'" class="join-better"><p>{{ words.openIn(better) }}</p><CopyLink /></footer>
  </main>
</template>
