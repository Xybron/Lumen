<script setup lang="ts">
import { computed } from 'vue';
import { Ellipsis } from 'lucide-vue-next';
import { useDesk } from '../state/desk';
import { words } from '../words';
import ChurchMark from './ChurchMark.vue';
import LumenMark from './LumenMark.vue';

/** The link's name, whose station this is, what is on air, and the connection. A sentence about that takes the church's place, so nothing below moves. */
const emit = defineEmits<{ menu: [] }>();
const { client, status } = useDesk(), engine = computed(() => client.sections.engine), link = computed(() => client.sections.link);
const word = computed(() => status.away.value ? words.reconnecting : words.connected);
</script>

<template>
  <header class="top" :class="{ away: status.away.value }">
    <ChurchMark v-if="link?.logo" :logo="link.logo" /><LumenMark v-else />
    <div class="top-main">
      <div class="top-row">
        <h1 dir="auto">{{ link?.name }}</h1>
        <span v-if="engine?.recording" class="on-air"><b aria-hidden="true">REC</b><span class="sr-only">{{ words.recording }}</span></span>
        <span v-if="engine?.streaming" class="on-air"><b aria-hidden="true">LIVE</b><span class="sr-only">{{ words.streaming }}</span></span>
        <span class="wire"><i aria-hidden="true" /><span>{{ word }}</span></span>
      </div>
      <p v-if="status.line.value" class="top-line">{{ status.line.value }}</p>
      <p v-else-if="link && link.station !== link.name" class="top-station" dir="auto">{{ link.station }}</p>
    </div>
    <button type="button" class="icon-btn" :aria-label="words.menu" aria-haspopup="dialog" @click="emit('menu')"><Ellipsis :size="22" /></button>
  </header>
</template>
