<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue';
import SleepCover from './components/SleepCover.vue';
import DeskScreen from './screens/DeskScreen.vue';
import JoinScreen from './screens/JoinScreen.vue';
import { createDesk, provideDesk } from './state/desk';
import { PARK } from './state/park';
import { watchFingers } from './state/press';
import type { RemoteClient } from './types';
import '../styles/tokens.css';
import './styles/base.css';
import './styles/controls.css';
import './styles/desk.css';
import './styles/scenes.css';
import './styles/content.css';
import './styles/over.css';
import './styles/join.css';
import './styles/wide.css';

/** The phone page: every screen a volunteer sees. The connection behind it is in lib/. */
const props = defineProps<{ client: RemoteClient }>();
watchFingers();
const desk = createDesk(props.client), { view, said, sheets } = desk, park = ref<HTMLElement>();
provideDesk(desk); provide(PARK, park);
const inside = computed(() => props.client.stage.at === 'in' && !!props.client.sections.link);
onMounted(() => { const { tiles, program } = props.client.pictures; for (const video of [tiles, program]) if (!video.isConnected) park.value!.append(video); });

// One tap wakes the page and nothing else: the cover stays a moment longer, for a second tap.
const covered = ref(props.client.asleep);
let timer: ReturnType<typeof setTimeout> | undefined;
watch(() => props.client.asleep, asleep => { clearTimeout(timer); if (asleep) covered.value = true; else timer = setTimeout(() => { covered.value = false; }, 400); });
onBeforeUnmount(() => clearTimeout(timer));
</script>

<template>
  <div class="remote" :style="{ height: `${view.size.height}px`, transform: view.size.top ? `translateY(${view.size.top}px)` : undefined, '--page': `${view.size.height}px` }" @touchstart.passive="() => {}">
    <DeskScreen v-if="inside" :inert="client.asleep || sheets > 0" />
    <JoinScreen v-else :client="client" :inert="client.asleep" />
    <div id="remote-sheets" :inert="client.asleep" />
    <SleepCover v-if="covered" :gone="!client.asleep" @click="client.asleep && client.wake()" />
    <p class="sr-only" role="status"><span :key="said.n">{{ said.text }}</span></p>
    <div ref="park" class="park" aria-hidden="true" />
  </div>
</template>
