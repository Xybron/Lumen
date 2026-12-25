<script setup lang="ts">
import { ChevronRight } from 'lucide-vue-next';
import type { RemoteLink } from '../../../../shared/remote-control';
import { lastUsed, linkSummary, phoneCount } from '@/lib/remote/words';
import { useRemoteLinksStore } from '@/stores/remote-links';
import RemoteNotices from './RemoteNotices.vue';
import RemoteServiceNotice from './RemoteServiceNotice.vue';

const props = defineProps<{ now: number }>();
const store = useRemoteLinksStore();
function detail(link: RemoteLink) {
  const connected = link.phones.filter(phone => phone.connected).length;
  return [linkSummary(link, store.data?.areas ?? [], props.now), connected ? phoneCount(connected) : link.state === 'on' && link.endsAt === null ? lastUsed(link, props.now).toLowerCase() : ''].filter(Boolean).join(' · ');
}
/** The switch goes over when the station has done it, not when it is pressed. */
function turn(link: RemoteLink, event: Event) { (event.target as HTMLInputElement).checked = link.state === 'on'; void store.turn(link, link.state !== 'on'); }
</script>

<template>
  <div class="dialog-body share-page">
    <RemoteServiceNotice />
    <ul class="share-rows">
      <li v-for="link in store.links" :key="link.id" class="share-link" :class="{ off: link.state !== 'on' }">
        <button type="button" class="share-row" @click="store.turnTo(link.id)"><span class="share-row-copy"><strong>{{ link.name }}</strong><small>{{ detail(link) }}</small></span><ChevronRight :size="14" aria-hidden="true" /></button>
        <input type="checkbox" role="switch" class="inspector-switch" :aria-label="link.name" :aria-busy="link.id in store.turning" :checked="link.state === 'on'" @change="turn(link, $event)">
      </li>
    </ul>
  </div>
  <RemoteNotices />
</template>

<style scoped>
ul { padding: 0; list-style: none; }
.share-link { display: flex; align-items: center; gap: 10px; min-width: 0; padding-right: 10px; }
.share-link .share-row { min-height: 54px; }
.share-link.off strong { color: var(--text-muted); }
.share-link [aria-busy="true"] { opacity: .55; }
</style>
