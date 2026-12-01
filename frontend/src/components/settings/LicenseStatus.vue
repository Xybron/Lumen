<script setup lang="ts">
import ReleaseComputer from './ReleaseComputer.vue';
import { computed, ref } from 'vue';
import { KeyRound, RefreshCw, Download, WifiOff } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import { useAccessStore } from '@/stores/access';
const access = useAccessStore(), busy = ref(false);
const until = computed(() => access.status?.offlineUntil ? new Date(access.status.offlineUntil).toLocaleDateString(undefined,{ dateStyle:'long' }) : 'Reconnect to renew');
async function check() { busy.value = true; try { await access.action('check'); toast.success(access.status?.update ? 'An update is available' : access.status?.updateError ? 'Working with saved license information' : 'Your station is up to date', { description: access.status?.updateError || `Offline access through ${until.value}.` }); } catch(e) { toast.error((e as Error).message); } finally { busy.value = false; } }
</script>
<template>
  <div class="settings-license-summary"><KeyRound :size="23"/><div><h2>{{ access.status?.workspace?.name || 'Church workspace' }}</h2><p>{{ access.status?.account?.email }}</p></div><span class="settings-status">{{ access.status?.offlineUntil ? 'Activated' : 'Renewal needed' }}</span></div>
  <div class="settings-section"><div class="settings-explanation-row"><span>License</span><p>One church workspace, one account and one production computer. Remote helpers pair without another license.</p></div><div class="settings-explanation-row"><span>Offline access</span><p>Available through {{ until }}. Open Lumen online to renew your 30-day allowance.</p></div><div class="settings-explanation-row"><span>This session</span><p>License and required-update checks happen before a new session. They never stop an active service.</p></div></div>
  <div class="settings-section"><div class="settings-section-heading"><div><h2>Lumen {{ access.status?.version }}</h2><p>{{ access.status?.update ? `Version ${access.status.update.release.version} is available.` : 'Updates are downloaded and installed manually.' }}</p></div><button class="settings-button" :disabled="busy" @click="check"><RefreshCw :size="15"/>{{ busy ? 'Checking…' : 'Check for updates & renew' }}</button></div><template v-if="access.status?.update"><p class="settings-muted" style="white-space:pre-line">{{ access.status.update.release.notes }}</p><a class="settings-button settings-button-primary" :href="access.status.update.release.download_url" target="_blank" rel="noopener noreferrer"><Download :size="15"/>Download {{ access.status.update.release.version }}</a><p class="settings-muted" style="margin-top:12px">Finish your service, download the installer, quit Lumen and install it. Your content stays on this computer.</p></template><p v-if="access.status?.updateError" class="settings-muted">{{ access.status.updateError }}</p></div>
  <ReleaseComputer/>
  <div class="settings-notice"><WifiOff :size="19"/><p>Manual license approval · LAB early access. One active production computer per church workspace.</p></div>
</template>
