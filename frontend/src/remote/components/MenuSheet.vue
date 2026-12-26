<script setup lang="ts">
import { computed, ref } from 'vue';
import { Globe, LogOut, Wifi } from 'lucide-vue-next';
import type { RemoteArea } from '../../../../shared/remote-control.js';
import { FADES, useDesk } from '../state/desk';
import { createPress } from '../state/press';
import { words } from '../words';
import BottomSheet from './BottomSheet.vue';
import ChurchMark from './ChurchMark.vue';
import SegmentedChoice from './SegmentedChoice.vue';

const emit = defineEmits<{ close: [] }>();
const { client, areas, settings, status, taps, panes, ready, off, holder } = useDesk(), say = words.settings, leaving = ref(false);
const scenes = computed(() => areas.value.includes('scenes'));
/** Where one tap could go live: any page in front except Main audio. */
const tapAreas = computed(() => panes.value.filter(area => ready.value && area !== 'audio'));
/** The sheet covers the page that says why it is off. */
const about = (area: RemoteArea) => { const by = holder(area); return status.away.value ? status.line.value : by ? words.isOn(by.name, area) : say.tapsText; };
const fades = FADES.map(ms => ({ id: ms, label: words.scenes.seconds(ms) })), sizes = [{ id: 'large' as const, label: say.sizes.large }, { id: 'small' as const, label: say.sizes.small }];
function toggle(area: RemoteArea) { taps.value = taps.value === area ? null : area; emit('close'); }
const press = createPress(() => ''); // Leave comes up under the finger that asked.
</script>

<template>
  <BottomSheet :title="client.sections.link?.name ?? ''" :text="[client.me?.name, client.sections.link?.station].filter(Boolean).join(' · ')" @close="emit('close')">
    <template v-if="client.sections.link?.logo" #mark><ChurchMark :logo="client.sections.link.logo" /></template>
    <p class="menu-path"><component :is="client.inside ? Wifi : Globe" :size="18" aria-hidden="true" /><span>{{ client.inside ? say.same : say.internet }}<small v-if="status.line.value === words.outage">{{ say.still }}</small></span></p>
    <button v-for="area in tapAreas" :key="area" type="button" class="menu-switch" role="switch" :aria-checked="taps === area" :disabled="off(area)" @click="toggle(area)">
      <span><b>{{ say.taps }}<template v-if="tapAreas.length > 1"> · {{ words.areaName(area) }}</template></b><small>{{ about(area) }}</small></span><i aria-hidden="true" />
    </button>
    <template v-if="scenes">
      <p class="menu-label">{{ say.fade }}</p><SegmentedChoice v-model="settings.fade" :label="say.fade" :items="fades" />
      <p class="menu-label">{{ say.tiles }}</p><SegmentedChoice v-model="settings.tiles" :label="say.tiles" :items="sizes" />
    </template>
    <button v-if="!leaving" type="button" class="btn menu-leave" @click="leaving = true"><LogOut :size="18" aria-hidden="true" />{{ say.leave }}</button>
    <div v-else class="menu-sure"><p>{{ say.leaveText }}</p><button type="button" class="btn" @click="leaving = false">{{ say.stay }}</button><button type="button" class="btn danger" @pointerdown="press.down('')" @click="press.counts('', $event) && client.leave()">{{ say.leaveNow }}</button></div>
  </BottomSheet>
</template>
