<script setup lang="ts">
import { computed, ref } from 'vue';
import { LogOut, Monitor, LoaderCircle } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import { useAccessStore } from '@/stores/access';
import { useIdentityStore } from '@/stores/identity';
import { useConfirmation } from '@/composables/useConfirmation';
import { navigateWorkspace } from '@/composables/useWorkspaceDock';
import { Notice } from '@/components/ui/notice';
const access = useAccessStore(), identity = useIdentityStore(), { confirmAction } = useConfirmation();
const busy = ref(false), error = ref('');
const pending = computed(() => access.status?.releasePending);
async function release() {
  if (busy.value) return;
  if (!pending.value && !await confirmAction({
    title: 'Release this computer?',
    description: 'Sign out and free this workspace’s license so you can activate Lumen on another computer.',
    confirmLabel: 'Sign out & release', tone: 'danger',
    details: ['You’ll need an internet connection to confirm the release.', 'Your notes, media, recordings and settings stay on this computer.'],
    note: 'Stop streaming, recording, listening and the Studio engine first. Close any projection windows.',
  })) return;
  await navigateWorkspace(async () => {
    busy.value = true; error.value = '';
    try { await access.action('release'); await identity.load(); toast.success('This computer is released', { description: 'You can now activate your workspace on another computer.' }); }
    catch (e) { error.value = (e as Error).message; }
    finally { busy.value = false; }
  });
}
</script>
<template>
  <section class="settings-section release-computer">
    <div class="settings-section-heading"><div><h2><Monitor :size="17"/>Move to another computer</h2><p>Release this station when you’re ready to switch.</p></div></div>
    <p class="settings-muted">Signing out alone keeps this computer activated. Releasing it frees your license and signs out all local sessions. Your content stays here; export a station backup if you want to take it with you.</p>
    <div v-if="pending" class="release-computer-pending" role="status"><strong>Waiting for release confirmation</strong><p>Reconnect to the internet and finish the release. Production is paused while Lumen confirms which computer owns the license.</p></div>
    <p v-if="access.status?.releaseBlockedReason" class="settings-muted">{{ access.status.releaseBlockedReason }}</p>
    <Notice v-if="error" class="release-computer-error" :message="error" />
    <button class="settings-button" :disabled="busy || !!access.status?.releaseBlockedReason || (!access.status?.canRelease && !pending)" @click="release"><LoaderCircle v-if="busy" :size="15" class="release-computer-spin"/><LogOut v-else :size="15"/>{{ busy ? 'Confirming release…' : pending ? 'Finish release' : 'Sign out & release this computer' }}</button>
    <p class="settings-muted release-computer-help">Can’t access the previous computer? Contact Lumen to reset its activation.</p>
  </section>
</template>
<style scoped>
.release-computer h2{display:flex;align-items:center;gap:9px}.release-computer>.settings-muted{max-width:650px;line-height:1.8;margin:0 0 18px}.release-computer-pending{padding:16px 18px;margin:0 0 18px;border:1px solid #cfac6c40;background:#cfac6c0b;border-radius:12px;color:#d8bc87;font-size:12px;line-height:1.7}.release-computer-pending p{margin:5px 0 0}.release-computer-error{font-size:12px;line-height:1.7;color:var(--status-danger,#ef9b97);margin:0 0 16px}.release-computer>.release-computer-help{font-size:11px;margin:14px 0 0}.release-computer-spin{animation:release-spin 1s linear infinite}@keyframes release-spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.release-computer-spin{animation:none}}
</style>
