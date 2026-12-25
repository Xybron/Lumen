<script setup lang="ts">
import { computed } from 'vue';
import { Smartphone } from 'lucide-vue-next';
import { phoneCount } from '@/lib/remote/words';
import { useIdentityStore } from '@/stores/identity';
import { useRemoteLinksStore } from '@/stores/remote-links';

const store = useRemoteLinksStore(), identity = useIdentityStore();
const label = computed(() => ['Share remote', store.connected ? `${phoneCount(store.connected)} connected` : 'no phones connected', ...store.requests.length ? [`${store.requests.length} waiting to join`] : []].join(', '));
</script>

<template>
  <button v-if="store.links.length && identity.can('*', 'author')" type="button" class="remote-header-button" aria-haspopup="dialog" :aria-expanded="store.open" :aria-label="label" :title="label" @click="store.show()">
    <Smartphone :size="16" aria-hidden="true" /><span v-if="store.connected" class="remote-header-count">{{ store.connected }}</span><span v-if="store.requests.length" class="remote-header-waiting">{{ store.requests.length }}</span>
  </button>
</template>

<style scoped>
.remote-header-button { position: relative; display: inline-flex; flex: none; align-items: center; justify-content: center; gap: 7px; min-width: 35px; min-height: 35px; margin-left: auto; padding: 7px 9px; border: 1px solid transparent; border-radius: 7px; background: transparent; color: var(--text-muted); font-size: 12px; font-weight: 500; line-height: 1.4; }
.remote-header-button:hover { background: var(--bg-hover); color: var(--text-primary); }
.remote-header-button:focus-visible { outline: 2px solid var(--accent); outline-offset: 3px; }
.remote-header-count { color: var(--text-primary); font-variant-numeric: tabular-nums; }
.remote-header-waiting { min-width: 17px; height: 17px; padding: 0 5px; border-radius: 9px; background: var(--accent); color: var(--accent-foreground); font-size: 11px; font-weight: 600; line-height: 17px; text-align: center; font-variant-numeric: tabular-nums; }
@media (pointer: coarse) { .remote-header-button { min-width: 44px; min-height: 44px; } }
</style>
