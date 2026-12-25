<script setup lang="ts">
import { computed } from 'vue';
import type { RemoteArea } from '../../../../shared/remote-control.js';
import { useDesk } from '../state/desk';
import { words } from '../words';
import NoticeCard from './NoticeCard.vue';

/** What lies over the end of a list, the newest nearest to the thumb. */
const props = defineProps<{ area: RemoteArea }>();
const desk = useDesk(), { client, notices, panes, view, status } = desk;
const first = computed(() => panes.value[0] === props.area);
const holder = computed(() => notices.has(`hold:${props.area}`) ? null : desk.holder(props.area));
const shown = computed(() => notices.shown.filter(notice => (notice.area && panes.value.includes(notice.area) ? notice.area === props.area : first.value) && !(holder.value && notice.key === `held:${props.area}`)));
const nearby = computed(() => first.value && client.pictures.nearby && !desk.away.value);
</script>

<template>
  <NoticeCard v-if="first && status.cutOff.value" :text="words.cutOff" />
  <NoticeCard v-else-if="first && status.line.value && view.layout.value === 'side'" :text="status.line.value" waiting />
  <NoticeCard v-if="nearby" :text="words.nearby" :action="{ label: words.allow, run: () => client.pictures.allowNearby() }" />
  <NoticeCard v-if="holder" :key="holder.phone" :text="words.isOn(holder.name, area)" :action="{ label: words.takeOver, run: () => desk.takeOver(area) }" />
  <NoticeCard v-for="notice in shown" :key="notice.id" :text="notice.text" :action="notice.action" :close="notice.close" @close="notices.drop(notice.key)" />
</template>
