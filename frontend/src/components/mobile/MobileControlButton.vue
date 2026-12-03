<script setup lang="ts">
import { Skeleton, SkeletonIndicator } from '@/components/ui/skeleton';
import { computed, onBeforeUnmount, onDeactivated, ref, watch } from 'vue';
import QRCode from 'qrcode';
import { useRoute } from 'vue-router';
import { Smartphone, Copy, Check, ShieldCheck, X } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { useConfirmation } from '@/composables/useConfirmation';
import { mobileRequest } from '@/lib/mobile/controller';
import type { MobileManagement, MobilePairing, MobilePermissions } from '../../../../shared/mobile-controller';
defineProps<{ hideTrigger?: boolean }>();
const route = useRoute();

const open = ref(false), management = ref<MobileManagement | null>(null), pairing = ref<MobilePairing | null>(null), loading = ref(false), busy = ref(false), error = ref(''), copied = ref('');
defineExpose({ show: () => { open.value = true; } });
watch(() => route.fullPath, () => { open.value = false; });
onDeactivated(() => { open.value = false; });
const qr = ref(''), clock = ref(Date.now());
const expired = computed(() => !!pairing.value && pairing.value.expiresAt <= clock.value);
watch(pairing, async value => {
  qr.value = '';
  if (!value?.url) return;
  try { const image = await QRCode.toDataURL(value.url, { width: 224, margin: 4, errorCorrectionLevel: 'M' }); if (pairing.value === value) qr.value = image; } catch { /* The copyable link remains available. */ }
});
const name = ref('Device operator'), permissions = ref<MobilePermissions>({ studio: true, channels: false, audio: false });
const { confirmAction } = useConfirmation();
let timer: ReturnType<typeof setInterval> | undefined, disposed = false;
async function refresh() {
  clock.value = Date.now();
  if (!open.value || busy.value || loading.value || document.hidden) return;
  loading.value = true;
  try { const value = await mobileRequest<MobileManagement>('/manage'); if (!disposed && open.value) management.value = value; }
  catch (cause) { if (!disposed && open.value) error.value = cause instanceof Error ? cause.message : 'Mobile access is unavailable.'; }
  finally { loading.value = false; }
}
watch(open, value => { clearInterval(timer); error.value = ''; pairing.value = null; copied.value = ''; if (value) { void refresh(); timer = setInterval(() => { void refresh(); }, 5000); } });
onBeforeUnmount(() => { disposed = true; clearInterval(timer); });
async function createPairing() {
  if (busy.value) return; busy.value = true; error.value = ''; pairing.value = null;
  try { pairing.value = await mobileRequest<MobilePairing>('/manage/pair', { method: 'POST', body: JSON.stringify({ name: name.value, permissions: permissions.value }) }); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : 'Could not create pairing.'; }
  finally { busy.value = false; }
}
async function copy(value: string, label: string) {
  try { await navigator.clipboard.writeText(value); copied.value = label; }
  catch { error.value = 'Clipboard access is unavailable. Select and copy the value below.'; }
}
async function revoke(id: string, deviceName: string) {
  if (!await confirmAction({ title: 'Disconnect device?', items: [{ name: deviceName, description: 'Connected device', kind: 'device' }], description: 'This device loses its station access immediately. Your desktop, scenes, stream and Main audio will not change.', confirmLabel: 'Disconnect device', tone: 'danger' })) return;
  busy.value = true; error.value = '';
  try { await mobileRequest(`/manage/devices/${encodeURIComponent(id)}`, { method: 'DELETE' }); }
  catch (cause) { error.value = cause instanceof Error ? cause.message : 'Could not disconnect the device.'; }
  finally { busy.value = false; }
  await refresh();
}
function expiry(value: number) { return new Date(value).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
</script>

<template>
  <button v-if="!hideTrigger" type="button" class="s-button mobile-control-entry" aria-label="Remote control" title="Pair a device for remote control" @click="open = true"><Smartphone :size="15" /><span class="button-label">Remote</span></button>
  <Dialog :open="open" @update:open="open = $event"><DialogContent class="remote-pair-dialog sm:max-w-[680px] gap-5"><DialogHeader><DialogTitle><span class="remote-pair-title"><Smartphone :size="22" />Remote control</span></DialogTitle><DialogDescription>{{ pairing ? 'Open the camera on your device and scan to connect.' : 'A second pair of hands for your scenes and channels.' }}</DialogDescription></DialogHeader>
    <div v-if="loading && !management" class="remote-pair-loading"><Skeleton width="60%" :height="14" /><Skeleton :height="36" /></div>
    <div v-else-if="management" class="remote-network-row"><span class="remote-network-dot" :class="{ enabled: management.enabled }" /><div><b>{{ management.enabled ? 'Ready on your network' : 'Available on this computer' }}</b><a v-if="management.url" :href="management.url" target="_blank" rel="noopener noreferrer">{{ management.url }}</a><RouterLink v-else to="/remote" target="_blank">Open local controller ↗</RouterLink></div><ShieldCheck :size="17" /></div>
    <template v-if="!pairing">
      <section class="remote-pair-setup">
        <label class="remote-device-field">Device name<input v-model="name" maxlength="60" placeholder="e.g. Switching iPad" /></label>
        <fieldset class="remote-permissions">
          <legend>What can this device control?</legend>
          <div class="remote-permission-options">
            <label><input v-model="permissions.studio" type="checkbox" /><span><b>Scenes</b><small>Preview, Cut, Fade and Quick Switch</small></span></label>
            <label><input v-model="permissions.channels" type="checkbox" /><span><b>Scripture, lyrics and presentations</b><small>Prepare content and send it live</small></span></label>
            <label><input v-model="permissions.audio" type="checkbox" /><span><b>Main audio</b><small>Mute and adjust the main input</small></span></label>
          </div>
        </fieldset>
      </section>
      <button class="remote-pair-primary" :disabled="busy || !Object.values(permissions).some(Boolean)" @click="createPairing"><SkeletonIndicator v-if="busy" />Create one-time pairing</button>
    </template>
    <section v-else class="remote-pair-step" data-mobile-private>
      <div class="remote-qr-panel"><img v-if="qr && !expired" :src="qr" alt="Scan to pair this device with Lumen" class="remote-pair-qr" /><div v-else class="remote-qr-empty"><Smartphone :size="32" /><b>{{ expired ? 'Pairing expired' : 'Use the code to connect' }}</b><span>{{ expired ? 'Create a fresh pairing when your device is ready.' : 'Open the controller link on your device.' }}</span></div><span :class="{ expired }">{{ expired ? 'This code can no longer be used' : `Single use · expires ${expiry(pairing.expiresAt)}` }}</span></div>
      <div class="remote-pair-instructions"><h3>Connect your device</h3><ol><li>Join this computer’s network.</li><li>Scan the QR code or open the link below.</li><li>Choose Pair this device, then Take control.</li></ol><p>Your main operator keeps full control in Studio.</p><button v-if="pairing.url && !expired" class="remote-pair-secondary" @click="copy(pairing.url, 'link')"><Check v-if="copied === 'link'" :size="15" /><Copy v-else :size="15" />{{ copied === 'link' ? 'Link copied' : 'Copy pairing link' }}</button><button v-if="expired" class="remote-pair-primary" :disabled="busy" @click="createPairing">Create fresh pairing</button><button class="remote-pair-back" @click="pairing = null">Change device access</button></div>
      <details v-if="!expired" class="remote-manual-pair"><summary>Pair manually</summary><label>Pairing code<input readonly :value="pairing.code" aria-label="Pairing code" data-team-private /></label><label v-if="pairing.url">Private pairing link<input readonly :value="pairing.url" aria-label="Private pairing link" data-team-private /></label></details>
    </section>
    <details class="remote-connection-help"><summary>First connection on this device?</summary><p>Trust this station’s certificate before opening its secure link. Once connected, add Lumen Remote to your Home Screen for a dedicated app window.</p><p v-if="!management?.enabled">Local-network access needs a secure connection configured on this station.</p></details>
    <section v-if="management?.devices.length" class="remote-paired-list"><h3>Connected devices <span>{{ management.devices.length }}</span></h3><div v-for="device in management.devices" :key="device.id"><Smartphone :size="17" /><span><b>{{ device.name }}</b><small>{{ management.lease?.deviceId === device.id ? 'Controlling' : 'Viewing' }} · until {{ expiry(device.expiresAt) }}</small></span><button :disabled="busy" :aria-label="`Disconnect ${device.name}`" @click="revoke(device.id, device.name)"><X :size="17" /></button></div></section>
    <p v-if="error" class="mobile-error" role="alert">{{ error }}</p>
  </DialogContent></Dialog>
</template>
<style scoped>
.remote-pair-dialog{max-width:680px;gap:20px}.remote-pair-title{display:flex;align-items:center;gap:10px}.remote-pair-title svg{color:var(--accent)}.remote-network-row{display:flex;align-items:center;gap:12px;border:1px solid var(--border-hair);border-radius:12px;padding:13px 15px;background:var(--surface-1)}.remote-network-dot{width:7px;height:7px;flex-shrink:0;border-radius:50%;background:var(--text-subtle)}.remote-network-dot.enabled{background:#96c7b7}.remote-network-row>div{display:grid;gap:4px;flex:1;min-width:0}.remote-network-row b{font-size:12px;font-weight:550}.remote-network-row a{font-size:11px;color:var(--text-muted);overflow-wrap:anywhere;text-decoration:none}.remote-network-row>svg{color:var(--text-subtle)}.remote-device-field{display:grid;gap:8px;font-size:12px;color:var(--text-muted)}.remote-pair-dialog input:not([type=checkbox]){width:100%;min-height:44px;border:1px solid var(--border-glow);border-radius:9px;padding:10px 12px;background:var(--surface-2);color:var(--text-primary);font:inherit;font-size:13px}/* The native legend sits outside a fieldset's content box. Put the rounded
   surface on its own child so the legend cannot cut into its background. */
.remote-permissions{min-inline-size:0;border:0;margin:18px 0 0;padding:0;background:transparent}
.remote-permissions legend{max-width:100%;padding:0;font-size:11px;line-height:1.5;color:var(--text-subtle)}
.remote-permission-options{margin-top:10px;border:1px solid var(--border-hair);border-radius:12px;overflow:hidden;background:var(--surface-1)}
.remote-permission-options>label+label{border-top:1px solid var(--border-hair)}.remote-pair-setup fieldset label{display:flex;align-items:center;gap:12px;min-height:64px;padding:12px 14px;background:var(--surface-1);cursor:pointer}.remote-pair-setup input[type=checkbox]{width:18px;height:18px;accent-color:var(--accent);flex-shrink:0}.remote-pair-setup fieldset span{display:grid;gap:4px;min-width:0;overflow-wrap:anywhere}.remote-pair-setup b{font-size:12px;font-weight:550}.remote-pair-setup small{font-size:11px;color:var(--text-subtle)}.remote-pair-primary,.remote-pair-secondary,.remote-pair-back{display:inline-flex;align-items:center;justify-content:center;gap:8px;min-height:44px;border-radius:9px;padding:10px 14px;font-size:12px;font-weight:550}.remote-pair-primary{border:1px solid var(--accent);background:var(--accent);color:#163449}.remote-pair-primary:disabled{opacity:.45}.remote-pair-secondary{background:var(--surface-2);border:1px solid var(--border-glow);color:var(--text-primary)}.remote-pair-back{border:0;background:transparent;color:var(--text-muted);font-weight:400}.remote-pair-step{display:grid;grid-template-columns:220px minmax(0,1fr);gap:20px;align-items:center}.remote-qr-panel{display:grid;justify-items:center;gap:10px}.remote-pair-qr{width:220px;height:220px;max-width:100%;border-radius:14px}.remote-qr-panel>span{font-size:10px;color:var(--text-subtle);text-align:center}.remote-qr-panel>.expired{color:#d6b580}.remote-qr-empty{min-height:210px;border:1px dashed var(--border-glow);border-radius:12px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;text-align:center;padding:18px;width:100%;color:var(--text-muted)}.remote-qr-empty b{font-size:13px}.remote-qr-empty span{font-size:11px;line-height:1.6}.remote-pair-instructions{display:flex;flex-direction:column;gap:10px;min-width:0}.remote-pair-instructions h3{font-size:15px;font-weight:550;margin:0}.remote-pair-instructions ol{padding-left:18px;display:grid;gap:10px;font-size:12px;color:var(--text-muted);line-height:1.5;margin:0}.remote-pair-instructions p{font-size:11px;line-height:1.6;color:var(--text-subtle);margin:0}.remote-manual-pair{grid-column:1/-1;border-top:1px solid var(--border-hair);padding-top:10px}.remote-manual-pair summary,.remote-connection-help summary{font-size:11px;color:var(--text-muted);cursor:pointer;min-height:30px;line-height:30px}.remote-manual-pair label{display:grid;gap:7px;font-size:11px;color:var(--text-muted);margin-top:10px}.remote-manual-pair input{font-family:ui-monospace,monospace!important;font-size:10px!important}.remote-connection-help{border-top:1px solid var(--border-hair);padding-top:8px}.remote-connection-help p{font-size:11px;line-height:1.7;color:var(--text-muted);margin:6px 0}.remote-paired-list{border-top:1px solid var(--border-hair);padding-top:14px}.remote-paired-list h3{font-size:12px;margin:0 0 8px;font-weight:550}.remote-paired-list h3>span{color:var(--text-subtle);margin-left:5px}.remote-paired-list>div{display:flex;align-items:center;gap:10px;padding:8px 0}.remote-paired-list span{display:grid;gap:4px;flex:1}.remote-paired-list b{font-size:12px;font-weight:500}.remote-paired-list small{font-size:10px;color:var(--text-subtle)}.remote-paired-list button{width:44px;height:44px;display:grid;place-items:center;background:transparent;border:0;color:var(--text-muted)}.remote-pair-loading{display:grid;gap:14px}
@media(max-width:500px){.remote-pair-step{grid-template-columns:1fr;gap:14px}.remote-pair-qr{width:180px;height:180px}.remote-pair-instructions h3,.remote-pair-instructions ol,.remote-pair-instructions>p{display:none}.remote-pair-dialog{gap:14px}.remote-pair-setup fieldset label{min-height:58px}}
</style>
