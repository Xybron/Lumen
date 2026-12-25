<script setup lang="ts">
import { computed } from 'vue';
import { Ellipsis } from 'lucide-vue-next';
import { useDesk } from '../state/desk';
import { words } from '../words';
import LumenMark from './LumenMark.vue';

/** The link's name, what is on air, and the connection. A sentence about it fits inside, so nothing below moves. */
const emit = defineEmits<{ menu: [] }>();
const { client, status } = useDesk(), engine = computed(() => client.sections.engine);
const word = computed(() => status.away.value ? words.reconnecting : words.connected);
</script>

<template>
  <header class="top" :class="{ away: status.away.value }">
    <LumenMark />
    <div class="top-main">
      <div class="top-row">
        <h1 dir="auto">{{ client.sections.link?.name }}</h1>
        <span v-if="engine?.recording" class="on-air"><b aria-hidden="true">REC</b><span class="sr-only">{{ words.recording }}</span></span>
        <span v-if="engine?.streaming" class="on-air"><b aria-hidden="true">LIVE</b><span class="sr-only">{{ words.streaming }}</span></span>
        <span class="wire"><i aria-hidden="true" /><span>{{ word }}</span></span>
      </div>
      <p v-if="status.line.value" class="top-line">{{ status.line.value }}</p>
    </div>
    <button type="button" class="icon-btn" :aria-label="words.menu" aria-haspopup="dialog" @click="emit('menu')"><Ellipsis :size="22" /></button>
  </header>
</template>
