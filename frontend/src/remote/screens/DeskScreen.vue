<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { LayoutGrid, Pause } from 'lucide-vue-next';
import type { RemoteArea } from '../../../../shared/remote-control.js';
import AreaTabs from '../components/AreaTabs.vue';
import DeskHeader from '../components/DeskHeader.vue';
import MenuSheet from '../components/MenuSheet.vue';
import StatePage from '../components/StatePage.vue';
import { useDesk } from '../state/desk';
import { words } from '../words';
import AudioScreen from './AudioScreen.vue';
import ContentScreen from './ContentScreen.vue';
import ScenesScreen from './ScenesScreen.vue';

/** While in: the header, the page of one area, or of two on a wide screen, and the tabs. */
const { client, view, channels, panes, areas, ready, place, layers, pressed } = useDesk(), menu = ref(false);
const layout = view.layout, tabs = computed(() => areas.value.length - Number(panes.value.length > 1) > 1);
const of = (area: RemoteArea) => channels.value.filter(channel => channel.area === area);
const channelOf = (area: RemoteArea) => of(area).find(channel => channel.id === place.channels[area]) ?? of(area)[0];
function press(event: Event) { pressed.value = (event.target as Element).closest('button'); layers.settle(); }
watch(() => ready.value ? panes.value : [], now => client.look({ areas: now, scenes: now.includes('scenes') }), { immediate: true });
</script>

<template>
  <div class="desk" :class="[layout, { keyboard: view.keyboard.value, 'no-tabs': !tabs, two: panes.length > 1 }]" @click.capture="press">
    <DeskHeader @menu="menu = true" />
    <main v-if="!ready" class="pane"><StatePage :icon="Pause" :title="words.paused.title" :text="client.sections.ready?.message || words.paused.text" /></main>
    <main v-else-if="!panes.length" class="pane"><StatePage :icon="LayoutGrid" :title="words.nothing.title" :text="words.nothing.text" /></main>
    <main v-else class="panes">
      <div v-for="(area, index) in panes" :key="index" class="pane">
        <ScenesScreen v-if="area === 'scenes'" />
        <AudioScreen v-else-if="area === 'audio'" :picture="panes.length === 1" />
        <ContentScreen v-else :key="channelOf(area).id" :channel="channelOf(area)" :siblings="of(area)" :picture="panes.length === 1" />
        <AreaTabs v-if="panes.length > 1 && index === 1" />
      </div>
    </main>
    <AreaTabs v-if="ready && panes.length === 1" />
    <MenuSheet v-if="menu" @close="menu = false" />
  </div>
</template>
