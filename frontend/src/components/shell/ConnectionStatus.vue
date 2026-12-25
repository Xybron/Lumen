<script setup lang="ts">
import { computed } from 'vue';
import { WifiOff, RefreshCw, ServerOff } from 'lucide-vue-next';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useConnectivityStore } from '@/stores/connectivity';
defineProps<{ compact?: boolean }>();
const connection = useConnectivityStore();
const disconnected = computed(() => connection.stationStatus === 'offline');
const visible = computed(() => connection.stationStatus !== 'online' || !connection.internetAvailable);
const label = computed(() => disconnected.value ? 'Station not responding' : connection.internetUnavailable ? 'Offline' : 'Connecting…');
</script>

<template>
  <Popover v-if="visible">
    <PopoverTrigger as-child>
      <button type="button" class="connection-status" :class="{ 'is-offline': connection.internetUnavailable || disconnected, 'is-compact': compact }" aria-label="Connection status" :title="label">
        <ServerOff v-if="disconnected" :size="13" /><WifiOff v-else-if="connection.internetUnavailable" :size="13" /><RefreshCw v-else :size="13" class="connection-spinner" />
        <span role="status" aria-live="polite">{{ label }}</span>
      </button>
    </PopoverTrigger>
    <PopoverContent side="top" align="end" class="connection-details">
      <strong>{{ label }}</strong>
      <p v-if="disconnected">This window can’t reach the Lumen station, so saving and live controls are paused until it answers. This is separate from the internet. If it lasts more than a minute, quit and reopen Lumen on the production computer.</p>
      <p v-else-if="connection.internetStatus === 'checking'">Checking the station’s internet connection. Your local workspace remains available.</p>
      <p v-else>Presentations, Notes, saved lyrics and scripture, uploaded media, Studio, recording and local outputs work without internet.</p>
      <p v-if="!disconnected">Cloud listening, intelligent cleanup, online lyrics, social streaming and opening a remote link need internet. Local listening works once its model is installed. Phones already connected on the same network keep working, and local Watch needs a connection to the station’s network.</p>
      <p v-if="!disconnected && !connection.browserOnline">This device also reports no internet. Cloud team features will resume when it reconnects.</p>
      <button type="button" :disabled="connection.checking" @click="connection.refresh()"><RefreshCw :size="13" />{{ connection.checking ? 'Checking…' : 'Check again' }}</button>
    </PopoverContent>
  </Popover>
</template>

<style scoped>
.connection-status{display:inline-flex;flex-shrink:0;align-items:center;gap:6px;min-height:32px;padding:5px 8px;border:1px solid var(--border-hair);border-radius:6px;background:var(--surface-1);color:var(--text-muted);font-size:11px;white-space:nowrap;transition:background .15s,color .15s}
.connection-status.is-offline{color:var(--status-pending);background:var(--status-pending-fill);border-color:var(--status-pending-border)}
.connection-status:hover{background:var(--surface-3)}.connection-status:focus-visible,.connection-details button:focus-visible{outline:2px solid var(--accent);outline-offset:3px}
.connection-details{width:310px;max-width:calc(100vw - 24px);padding:16px;background:var(--surface-2);color:var(--text-primary);font-size:12px;line-height:1.6}
.connection-details strong{font-size:13px}.connection-details p{margin-top:10px;color:var(--text-muted)}.connection-details button{display:flex;align-items:center;gap:7px;margin-top:14px;color:var(--accent)}.connection-details button:disabled{opacity:.5}
.connection-status{animation:connection-appear 150ms ease-out}.connection-spinner{animation:connection-spin 1.2s linear infinite}
.connection-status.is-compact span{display:none}
@keyframes connection-spin{to{transform:rotate(360deg)}}
@keyframes connection-appear{from{opacity:0;transform:translateY(2px)}to{opacity:1;transform:translateY(0)}}
@media(max-width:600px){.connection-status span{display:none}.connection-status{min-width:32px;justify-content:center}}
@media(prefers-reduced-motion:reduce){.connection-status,.connection-spinner{transition:none;animation:none}}
</style>
