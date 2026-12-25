<script setup lang="ts">
import { computed } from 'vue';
import { BookOpen, LayoutGrid, Music2, NotebookPen, Presentation, Volume2 } from 'lucide-vue-next';
import type { RemoteArea, RemoteLinkInput, RemotePhone } from '../../../../shared/remote-control';
import { REMOTE_AREA_NAMES, remoteAreasOf } from '../../../../shared/remote-control.js';
import { useRemoteLinksStore } from '@/stores/remote-links';
import RemoteChoice from './RemoteChoice.vue';
import RemotePeople from './RemotePeople.vue';

const props = defineProps<{ link: Omit<RemoteLinkInput, 'name'> & { phones?: RemotePhone[] }; /** "Works until …" */ ends: string }>();
const emit = defineEmits<{ change: [fields: Partial<RemoteLinkInput>] }>();
const store = useRemoteLinksStore();
const icons = { scenes: LayoutGrid, scripture: BookOpen, lyrics: Music2, notes: NotebookPen, slides: Presentation, audio: Volume2 };
const chosen = computed(() => remoteAreasOf(props.link.areas));
// An area this station has nothing for any more stays visible while the link still has it.
const shown = computed(() => remoteAreasOf([...store.data?.areas ?? [], ...props.link.areas === 'all' ? [] : props.link.areas]));
const isOn = (area: RemoteArea) => chosen.value.includes(area);
function toggle(area: RemoteArea) {
  const now = props.link.areas === 'all' ? shown.value : chosen.value;
  emit('change', { areas: now.includes(area) ? now.filter(item => item !== area) : remoteAreasOf([...now, area]) });
}
const who = [{ value: 'link', label: 'Anyone with the link' }, { value: 'people', label: 'Only people I choose' }] as const;
const until = [{ value: 'today', label: 'End of today' }, { value: 'week', label: '7 days' }, { value: 'off', label: 'I turn it off' }] as const;
</script>

<template>
  <section>
    <h3 id="share-areas" class="share-label">Can control</h3>
    <div class="share-chips" role="group" aria-labelledby="share-areas">
      <button type="button" class="share-chip" :aria-pressed="link.areas === 'all'" @click="emit('change', { areas: link.areas === 'all' ? shown : 'all' })">Everything</button>
      <button v-for="area in shown" :key="area" type="button" class="share-chip" :aria-pressed="isOn(area)" @click="toggle(area)"><component :is="icons[area]" :size="14" aria-hidden="true" />{{ REMOTE_AREA_NAMES[area] }}</button>
    </div>
    <p v-if="!chosen.length" class="share-error" role="alert">Choose at least one.</p>
  </section>
  <section>
    <h3 class="share-label">Who can open it</h3>
    <RemoteChoice label="Who can open it" :value="link.who" :options="who" @choose="value => emit('change', { who: value })" />
    <template v-if="link.who === 'link'">
      <label class="share-switch-row share-ask">Ask me before a new phone joins<input type="checkbox" role="switch" class="inspector-switch" :checked="link.ask" @change="emit('change', { ask: ($event.target as HTMLInputElement).checked })"></label>
      <p v-if="!link.ask" class="share-hint">Everyone who gets the link can control Lumen right away.</p>
    </template>
    <RemotePeople v-else :people="link.people" :phones="link.phones?.length ?? 0" @change="people => emit('change', { people })" />
  </section>
  <section>
    <h3 class="share-label">Works until</h3>
    <RemoteChoice label="Works until" :value="link.until" :options="until" @choose="value => emit('change', { until: value })" />
    <p class="share-hint" aria-live="polite">{{ ends }}</p>
  </section>
</template>

<style scoped>
.share-ask { margin-top: 10px; min-height: 28px; }
</style>
