<script setup lang="ts">
import { Skeleton, SkeletonIndicator } from '@/components/ui/skeleton';
import ProBadge from '@/components/licensing/ProBadge.vue';
import { useAccessStore } from '@/stores/access';
import { computed, nextTick, onBeforeUnmount, onDeactivated, ref, useId, watch } from 'vue';
import QRCode from 'qrcode';
import { useRoute } from 'vue-router';
import { Smartphone, Copy, Check, ShieldCheck, X, ArrowLeft, ArrowRight, Clapperboard, PanelsTopLeft, Volume2, CircleHelp, ChevronDown, ExternalLink, RefreshCw } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { useConfirmation } from '@/composables/useConfirmation';
import { mobileRequest } from '@/lib/mobile/controller';
import type { MobileManagement, MobilePairing, MobilePermissions } from '../../../../shared/mobile-controller';
import { Notice } from '@/components/ui/notice';
import { toast } from 'vue-sonner';
import { networkLabel, remoteAccessStatus, remoteHelp } from '@/lib/mobile/remote-access';
import RemoteConnectionHelp from './RemoteConnectionHelp.vue';
defineProps<{ hideTrigger?: boolean }>();
const route = useRoute();
const access = useAccessStore();
function show() { if (access.requirePro('remote')) open.value = true; }

const open = ref(false), management = ref<MobileManagement | null>(null), pairing = ref<MobilePairing | null>(null), loading = ref(false), busy = ref(false), error = ref(''), copied = ref('');
defineExpose({ show });
watch(() => route.fullPath, () => { open.value = false; });
onDeactivated(() => { open.value = false; });
const qr = ref(''), clock = ref(Date.now()), settingUp = ref(false), selectedAddress = ref(''), firewallHint = ref(false);
// Studio only runs on the station itself, so this is the station's platform and its firewall's words.
const platform = navigator.platform, help = remoteHelp(platform);
const expired = computed(() => !!pairing.value && pairing.value.expiresAt <= clock.value);
// One link per network this computer is on (LAN, Wi-Fi, its own hotspot); the QR shows the chosen one.
const pairingLinks = computed(() => pairing.value?.links ?? (pairing.value?.url ? [{ address: '', hotspot: false, url: pairing.value.url }] : []));
const pairingLink = computed(() => pairingLinks.value.find(link => link.address === selectedAddress.value) ?? pairingLinks.value[0]);
watch(() => pairingLink.value?.url, async url => {
  qr.value = '';
  if (!url) return;
  try { const image = await QRCode.toDataURL(url, { width: 224, margin: 4, errorCorrectionLevel: 'M' }); if (pairingLink.value?.url === url) qr.value = image; } catch { /* The copyable link remains available. */ }
});
const name = ref('Device operator'), permissions = ref<MobilePermissions>({ studio: true, channels: false, audio: false });
const helpOpen = ref(false), manualOpen = ref(false), deviceInput = ref<HTMLInputElement | null>(null), backButton = ref<HTMLButtonElement | null>(null);
const helpId = useId(), permissionId = useId();
const hasPermissions = computed(() => Object.values(permissions.value).some(Boolean));
const status = computed(() => remoteAccessStatus(management.value, platform));
const networkReady = computed(() => status.value.ready);
const canPair = computed(() => networkReady.value && !!name.value.trim() && hasPermissions.value && !busy.value);
const canSubmit = computed(() => networkReady.value ? canPair.value : status.value.canSetUp && !busy.value);
const submitLabel = computed(() => busy.value ? settingUp.value ? 'Turning on phone access…' : 'Creating pairing code…' : !management.value ? 'Checking connection…' : networkReady.value ? 'Create pairing code' : status.value.canSetUp ? 'Turn on phone access' : 'Phone access unavailable');
const submitHint = computed(() => !management.value ? 'Waiting for this station’s connection status.' : status.value.canSetUp ? help.setup : !networkReady.value ? status.value.detail : !name.value.trim() ? 'Enter a name so your team can identify this device.' : 'A private, single-use code. Valid for 2 minutes.');
const permissionOptions = [
  { key: 'studio' as const, label: 'Scenes', description: 'Preview and switch scenes', icon: Clapperboard },
  { key: 'channels' as const, label: 'Channels', description: 'Scripture, lyrics and presentations', icon: PanelsTopLeft },
  { key: 'audio' as const, label: 'Main audio', description: 'Adjust volume and mute', icon: Volume2 },
];
const accessSummary = computed(() => {
  const labels = permissionOptions.filter(option => permissions.value[option.key]).map(option => option.label);
  return labels.length === 1 ? `${labels[0]} only` : labels.join(' · ');
});
const { confirmAction } = useConfirmation();
let timer: ReturnType<typeof setInterval> | undefined, disposed = false, generation = 0;
async function refresh() {
  clock.value = Date.now();
  if (!open.value || busy.value || loading.value || document.hidden) return;
  loading.value = true;
  const requestGeneration = generation;
  try { const value = await mobileRequest<MobileManagement>('/manage'); if (!disposed && open.value && requestGeneration === generation) management.value = value; }
  catch (cause) { if (!disposed && open.value && requestGeneration === generation) error.value = cause instanceof Error ? cause.message : 'Mobile access is unavailable.'; }
  finally { if (requestGeneration === generation) loading.value = false; }
}
watch(open, value => {
  generation++; clearInterval(timer); error.value = ''; pairing.value = null; copied.value = ''; helpOpen.value = false; manualOpen.value = false; busy.value = false; settingUp.value = false; loading.value = false; selectedAddress.value = ''; firewallHint.value = false;
  if (value) {
    management.value = null; void refresh(); let tick = 0;
    timer = setInterval(() => { clock.value = Date.now(); if (++tick % 5 === 0) void refresh(); }, 1000);
  }
});
onBeforeUnmount(() => { disposed = true; clearInterval(timer); });
async function createPairing() {
  if (!canPair.value) return;
  busy.value = true; error.value = ''; copied.value = ''; manualOpen.value = false;
  const requestGeneration = generation;
  try {
    const value = await mobileRequest<MobilePairing>('/manage/pair', { method: 'POST', body: JSON.stringify({ name: name.value.trim(), permissions: permissions.value }) });
    if (!disposed && open.value && requestGeneration === generation) { pairing.value = value; clock.value = Date.now(); busy.value = false; await nextTick(); backButton.value?.focus(); }
  }
  catch (cause) { if (!disposed && open.value && requestGeneration === generation) error.value = cause instanceof Error ? cause.message : 'Could not create pairing.'; }
  finally { if (requestGeneration === generation) busy.value = false; }
}
/** One step on this computer: makes its private certificate and starts listening for phones. */
async function setUp() {
  if (!status.value.canSetUp || busy.value) return;
  busy.value = true; settingUp.value = true; error.value = '';
  const requestGeneration = generation;
  try {
    const value = await mobileRequest<MobileManagement>('/manage/setup', { method: 'POST', signal: AbortSignal.timeout(15000) });
    if (!disposed && open.value && requestGeneration === generation) {
      management.value = value;
      // The firewall asks now, as phones can first reach this computer.
      if (value.enabled) { firewallHint.value = true; toast.success('Phone access is on', { description: 'Pair a phone or tablet to control this station.' }); }
      await nextTick(); deviceInput.value?.focus();
    }
  }
  catch (cause) { if (!disposed && open.value && requestGeneration === generation) error.value = cause instanceof Error ? cause.message : 'Could not turn on phone access.'; }
  finally { if (requestGeneration === generation) { busy.value = false; settingUp.value = false; } }
}
async function showTrustHelp() { helpOpen.value = true; await nextTick(); document.getElementById(helpId)?.scrollIntoView({ block: 'nearest' }); }
async function copy(value: string, label: string) {
  try { await navigator.clipboard.writeText(value); copied.value = label; }
  catch { manualOpen.value = true; error.value = 'Clipboard access is unavailable. Select and copy the value under Pair manually.'; }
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
async function focusSetup(event?: Event) { event?.preventDefault(); await nextTick(); deviceInput.value?.focus(); }
function editAccess() { pairing.value = null; copied.value = ''; manualOpen.value = false; error.value = ''; void focusSetup(); }
</script>

<template>
  <button v-if="!hideTrigger" type="button" class="s-button mobile-control-entry" aria-label="Remote control" title="Pair a device for remote control" @click="show"><Smartphone :size="15" /><span class="button-label">Remote</span><ProBadge feature="remote"/></button>
  <Dialog :open="open" @update:open="open = $event">
    <DialogContent class="remote-pair-dialog p-0 gap-0 sm:max-w-[736px]" @open-auto-focus="focusSetup">
      <DialogHeader class="remote-pair-header">
        <DialogTitle class="remote-pair-title"><Smartphone :size="17" />Remote control</DialogTitle>
        <DialogDescription class="sr-only">Pair a phone or tablet and choose which scenes, channels and audio it can control.</DialogDescription>
      </DialogHeader>
      <div class="remote-pair-layout">
        <aside class="remote-pair-intro">
          <img src="/images/remote-control-glass.webp" alt="" class="remote-pair-art" width="640" height="640" />
          <h2>A second pair<br />of hands.</h2>
          <p class="remote-intro-copy">Control scenes, content and audio from your phone or tablet.</p>
          <div class="remote-network" :class="{ 'is-ready': networkReady }">
            <div v-if="loading && !management" class="remote-pair-loading" role="status" aria-label="Checking network access"><Skeleton width="75%" :height="12" /><Skeleton width="90%" :height="10" /></div>
            <template v-else>
              <b><span class="remote-network-dot" />{{ status.title }}</b>
              <p>{{ status.detail }}</p>
              <p v-if="firewallHint && networkReady">{{ help.firewall }}</p>
              <a v-if="management?.url" class="remote-inline-link" :href="management.url" target="_blank" rel="noopener noreferrer">Open controller<ExternalLink :size="12" /></a>
              <RouterLink v-else-if="management" class="remote-inline-link" to="/remote" target="_blank" rel="noopener noreferrer">Open local controller<ExternalLink :size="12" /></RouterLink>
              <button v-else class="remote-inline-link" type="button" :disabled="loading" @click="refresh"><RefreshCw :size="12" />Try again</button>
            </template>
          </div>
        </aside>
        <form v-if="!pairing" class="remote-pair-main remote-pair-setup" @submit.prevent="networkReady ? createPairing() : setUp()">
          <div class="remote-section-heading"><h3>Pair a device</h3><p>Name your device and choose its controls.</p></div>
          <label class="remote-device-field"><span>Device name</span><input ref="deviceInput" v-model="name" maxlength="60" placeholder="e.g. Stage iPad" autocomplete="off" :disabled="busy" /></label>
          <fieldset class="remote-permissions" :disabled="busy">
            <legend>Device access</legend>
            <div class="remote-permission-options">
              <label v-for="option in permissionOptions" :key="option.key" class="remote-permission" :class="{ 'is-selected': permissions[option.key] }">
                <component :is="option.icon" :size="17" aria-hidden="true" />
                <span><b>{{ option.label }}</b><small :id="`${permissionId}-${option.key}`">{{ option.description }}</small></span>
                <input v-model="permissions[option.key]" type="checkbox" role="switch" class="remote-permission-switch" :aria-label="option.label" :aria-describedby="`${permissionId}-${option.key}`" />
              </label>
            </div>
          </fieldset>
          <p v-if="!hasPermissions" class="remote-validation" role="status">Choose at least one control to continue.</p>
          <div class="remote-pair-actions">
            <button type="submit" class="remote-pair-primary" :disabled="!canSubmit"><SkeletonIndicator v-if="busy" />{{ submitLabel }}<ArrowRight v-if="!busy" :size="15" /></button>
            <p>{{ submitHint }}</p>
          </div>
        </form>
        <section v-else class="remote-pair-main remote-pair-step" data-mobile-private>
          <div class="remote-pair-step-heading">
            <button ref="backButton" type="button" class="remote-pair-back" aria-label="Edit device access" :disabled="busy" @click="editAccess"><ArrowLeft :size="14" /></button>
            <div class="remote-section-heading"><h3>{{ expired ? 'Pairing expired' : qr ? 'Scan to connect' : 'Connect your device' }}</h3><p>{{ expired ? 'Create a new code when your device is ready.' : qr ? 'Open the camera on your device.' : 'Use the pairing link or code below.' }}</p></div>
          </div>
          <p class="remote-access-summary"><b>{{ name.trim() }}</b><span aria-hidden="true">·</span>{{ accessSummary }}</p>
          <div v-if="pairingLinks.length > 1 && !expired" class="remote-network-choice" role="group" aria-label="Network your device is on">
            <button v-for="link in pairingLinks" :key="link.address" type="button" :aria-pressed="link === pairingLink" @click="selectedAddress = link.address">{{ networkLabel(link) }}<small>{{ link.address }}</small></button>
          </div>
          <div class="remote-qr-panel">
            <img v-if="qr && !expired" :src="qr" alt="Scan to pair this device with Lumen" class="remote-pair-qr" />
            <div v-else class="remote-qr-empty"><component :is="expired ? RefreshCw : Smartphone" :size="27" /><b>{{ expired ? 'This code has expired' : 'Pair without scanning' }}</b><span>{{ expired ? 'Your device access choices are saved.' : 'Open the controller on your device and enter the pairing code.' }}</span></div>
            <p class="remote-expiry" :class="{ expired }" role="status">{{ expired ? 'This code can no longer be used' : `Single use · expires ${expiry(pairing.expiresAt)}` }}</p>
          </div>
          <ol v-if="!expired" class="remote-pair-instructions"><li><span>1</span><p>Join <b>{{ pairingLink?.hotspot ? 'this computer’s hotspot.' : 'this computer’s network.' }}</b></p></li><li><span>2</span><p>{{ qr ? 'Scan the code' : 'Open the controller link' }} and tap <b>Pair this device.</b></p></li><li><span>3</span><p>Choose <b>Take control</b> when you’re ready.</p></li></ol>
          <p v-if="!expired && management?.fingerprint" class="remote-trust-note">First time on this device? <button type="button" @click="showTrustHelp">Trust this computer once</button></p>
          <div class="remote-pair-actions">
            <button v-if="expired" type="button" class="remote-pair-primary" :disabled="!canPair" @click="createPairing"><SkeletonIndicator v-if="busy" /><RefreshCw v-else :size="15" />{{ busy ? 'Creating pairing code…' : 'Create fresh pairing' }}</button>
            <button v-else-if="pairingLink" type="button" class="remote-pair-secondary" @click="copy(pairingLink.url, 'link')"><Check v-if="copied === 'link'" :size="15" /><Copy v-else :size="15" />{{ copied === 'link' ? 'Link copied' : 'Copy pairing link' }}</button>
            <p v-if="expired && !networkReady">Network access is unavailable. Open Connection help below.</p>
          </div>
          <details v-if="!expired" class="remote-manual-pair" :open="manualOpen" @toggle="manualOpen = ($event.target as HTMLDetailsElement).open"><summary>Pair manually<ChevronDown :size="13" /></summary><label>Pairing code<input readonly :value="pairing.code" aria-label="Pairing code" data-team-private /></label><label v-if="pairingLink">Private pairing link<input readonly :value="pairingLink.url" aria-label="Private pairing link" data-team-private /></label></details>
        </section>
      </div>
      <section v-if="management?.devices.length" class="remote-paired-list" aria-label="Connected devices">
        <h3>Connected devices <span>{{ management.devices.length }}</span></h3>
        <div v-for="device in management.devices" :key="device.id" class="remote-paired-device"><Smartphone :size="17" /><span><b>{{ device.name }}</b><small>{{ management.lease?.deviceId === device.id ? 'Controlling' : 'Viewing' }} · until {{ expiry(device.expiresAt) }}</small></span><button type="button" :disabled="busy" :aria-label="`Disconnect ${device.name}`" @click="revoke(device.id, device.name)"><X :size="16" /></button></div>
      </section>
      <Notice v-if="error" class="remote-error" :message="error" />
      <footer class="remote-pair-footer"><button type="button" class="remote-help-toggle" :aria-expanded="helpOpen" :aria-controls="helpId" @click="helpOpen = !helpOpen"><CircleHelp :size="14" />Connection help</button><span><ShieldCheck :size="13" />Your desktop stays in control</span></footer>
      <RemoteConnectionHelp v-if="helpOpen" :id="helpId" :management="management" />
    </DialogContent>
  </Dialog>
</template>

<style scoped>
/* DialogContent portals its visible panel; only its own root needs a global selector. */
:global(.remote-pair-dialog[data-slot="dialog-content"]){width:736px;max-width:calc(100% - 24px);padding:0;gap:0;border-radius:var(--radius-dialog);background:var(--surface-1)}
.remote-pair-header{padding:19px 50px 19px 23px;border-bottom:1px solid var(--border-hair)}
.remote-pair-title{display:flex;align-items:center;gap:9px;font-size:15px;font-weight:550;letter-spacing:-.1px}
.remote-pair-title svg{color:var(--accent);flex-shrink:0}
.remote-pair-layout{display:grid;grid-template-columns:40% minmax(0,1fr);flex-shrink:0;min-width:0}
.remote-pair-intro{display:flex;flex-direction:column;min-width:0;padding:25px 26px 24px;background:var(--bg-base);border-right:1px solid var(--border-hair)}
.remote-pair-art{display:block;width:100%;height:208px;object-fit:contain;margin:4px auto 24px}
.remote-pair-intro h2{margin:0 0 10px;font-size:23px;font-weight:550;line-height:1.2;letter-spacing:-.65px}
.remote-intro-copy{margin:0;color:var(--text-muted);font-size:12px;line-height:1.7;max-width:230px}
.remote-network{margin-top:auto;padding-top:30px}
.remote-network>b{display:flex;align-items:center;gap:7px;font-size:11px;font-weight:500;color:var(--status-pending)}
.remote-network.is-ready>b{color:var(--status-ready)}
.remote-network-dot{width:5px;height:5px;flex-shrink:0;border-radius:50%;background:currentColor}
.remote-network>p{margin:6px 0 0 12px;color:var(--text-muted);font-size:11px;line-height:1.65}
.remote-inline-link{display:inline-flex;align-items:center;gap:5px;background:none;border:0;padding:0;min-height:30px;margin:4px 0 0 12px;font-size:11px;color:var(--text-muted);overflow-wrap:anywhere;text-decoration:none}
.remote-inline-link:hover{color:var(--text-primary)}
.remote-pair-loading{display:grid;gap:9px}
.remote-pair-main{display:flex;flex-direction:column;padding:26px 28px 24px;min-width:0}
.remote-section-heading h3{font-size:20px;font-weight:550;letter-spacing:-.45px;line-height:1.3;margin:0}
.remote-section-heading>p{font-size:12px;line-height:1.6;color:var(--text-muted);margin:6px 0 0}
.remote-device-field{display:grid;gap:8px;font-size:12px;font-weight:500;margin-top:25px}
.remote-device-field>input,.remote-manual-pair input{width:100%;height:41px;min-width:0;padding:10px 12px;border:1px solid var(--border-glow);border-radius:var(--radius-control);background:var(--surface-2);color:var(--text-primary);font:inherit;font-size:13px;font-weight:400}
.remote-permissions{min-inline-size:0;border:0;margin:24px 0 0;padding:0;background:transparent}
.remote-permissions legend{padding:0;font-size:12px;font-weight:500}
.remote-permission-options{margin-top:10px}
.remote-permission{display:flex;align-items:center;gap:10px;min-height:68px;padding:12px 0;cursor:pointer}
.remote-permission+.remote-permission{border-top:1px solid var(--border-hair)}
.remote-permission>svg{color:var(--text-muted);flex-shrink:0}
.remote-permission.is-selected>svg{color:var(--accent)}
.remote-permission>span{display:grid;gap:3px;flex:1;min-width:0;overflow-wrap:anywhere}
.remote-permission b{font-size:13px;font-weight:500}
.remote-permission small{font-size:11px;line-height:1.4;color:var(--text-muted)}
.remote-permission-switch{appearance:none;-webkit-appearance:none;position:relative;width:30px;height:18px;flex-shrink:0;margin:0 0 0 6px;border:1px solid var(--border-glow);border-radius:20px;background:var(--surface-3);cursor:inherit;transition:background .15s}
.remote-permission-switch:after{content:"";position:absolute;width:12px;height:12px;left:2px;top:2px;border-radius:50%;background:var(--text-muted);transition:transform .15s}
.remote-permission-switch:checked{background:var(--accent);border-color:var(--accent)}
.remote-permission-switch:checked:after{background:var(--accent-foreground);transform:translateX(12px)}
.remote-permissions:disabled{opacity:.6}
.remote-validation{font-size:11px;color:var(--status-pending);margin:9px 0 0}
.remote-pair-actions{margin-top:auto;padding-top:23px}
.remote-pair-primary,.remote-pair-secondary{display:flex;align-items:center;justify-content:center;gap:9px;min-height:41px;width:100%;padding:10px 14px;border-radius:var(--radius-control);font-size:12px;font-weight:550}
.remote-pair-primary{background:var(--accent);border:1px solid var(--accent);color:var(--accent-foreground)}
.remote-pair-primary:hover:not(:disabled){background:var(--accent-hover)}
.remote-pair-primary:disabled,.remote-pair-secondary:disabled{opacity:.45;cursor:not-allowed}
.remote-pair-secondary{background:var(--surface-2);color:var(--text-primary);border:1px solid var(--border-glow);font-weight:500}
.remote-pair-actions>p{margin:9px 0 0;font-size:11px;line-height:1.5;color:var(--text-muted);text-align:center}
.remote-pair-step-heading{display:flex;align-items:center;gap:12px}
.remote-pair-back{width:30px;height:30px;display:grid;place-items:center;flex-shrink:0;padding:0;border:1px solid var(--border-glow);border-radius:6px;background:transparent;color:var(--text-muted)}
.remote-access-summary{display:flex;align-items:baseline;justify-content:center;flex-wrap:wrap;gap:7px;margin:15px 0 0;font-size:11px;color:var(--text-muted);overflow-wrap:anywhere}
.remote-access-summary b{color:var(--text-primary);font-weight:500;max-width:100%}
.remote-network-choice{display:flex;gap:2px;margin:15px 0 0;padding:2px;border:1px solid var(--border-hair);border-radius:var(--radius-control);background:var(--surface-2)}
.remote-network-choice button{display:grid;flex:1 1 0;min-width:0;gap:1px;min-height:38px;padding:5px 8px;border:0;border-radius:calc(var(--radius-control) - 2px);background:transparent;color:var(--text-muted);font-size:11px;font-weight:500}
.remote-network-choice button:hover{color:var(--text-primary)}
.remote-network-choice small{font-family:ui-monospace,monospace;font-size:10px;font-weight:400;opacity:.8;overflow-wrap:anywhere}
.remote-trust-note{margin:12px 0 0;font-size:11px;color:var(--text-muted)}
.remote-trust-note button{padding:0;border:0;background:none;color:var(--text-primary);font:inherit;text-decoration:underline;text-underline-offset:2px}
.remote-qr-panel{display:grid;justify-items:center;gap:10px;margin:18px 0 20px}
.remote-pair-qr{width:180px;height:180px;max-width:100%;object-fit:contain;border-radius:10px;background:#fff}
.remote-expiry{margin:0;font-size:11px;color:var(--text-muted);text-align:center}
.remote-expiry.expired{color:var(--status-pending)}
.remote-qr-empty{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;min-height:180px;width:100%;padding:18px;border:1px dashed var(--border-glow);border-radius:10px;color:var(--text-muted);text-align:center}
.remote-qr-empty b{font-size:13px;font-weight:500}.remote-qr-empty span{font-size:11px;line-height:1.6}
.remote-pair-instructions{display:grid;gap:10px;margin:0;padding:0;list-style:none}
.remote-pair-instructions li{display:flex;align-items:flex-start;gap:8px;color:var(--text-muted);font-size:11px;line-height:1.5}
.remote-pair-instructions li>span{display:grid;place-items:center;flex-shrink:0;width:17px;height:17px;border-radius:50%;background:var(--surface-3);color:var(--text-primary);font-size:10px}
.remote-pair-instructions p{margin:0}.remote-pair-instructions b{font-weight:500;color:var(--text-primary)}
.remote-manual-pair{margin-top:14px;color:var(--text-muted);font-size:11px}
.remote-manual-pair summary{display:flex;align-items:center;gap:7px;min-height:30px;cursor:pointer;list-style:none}.remote-manual-pair summary::-webkit-details-marker{display:none}
.remote-manual-pair[open] summary svg{transform:rotate(180deg)}
.remote-manual-pair label{display:grid;gap:6px;margin-top:10px}.remote-manual-pair input{font-family:ui-monospace,monospace;font-size:11px}
.remote-paired-list{flex-shrink:0;padding:18px 23px;border-top:1px solid var(--border-hair)}
.remote-paired-list h3{margin:0 0 6px;font-size:12px;font-weight:500}.remote-paired-list h3>span{color:var(--text-muted);margin-left:5px}
.remote-paired-device{display:flex;align-items:center;gap:10px;padding:8px 0}.remote-paired-device>svg{color:var(--text-muted);flex-shrink:0}
.remote-paired-device>span{display:grid;gap:3px;flex:1;min-width:0;overflow-wrap:anywhere}.remote-paired-device b{font-size:12px;font-weight:500}.remote-paired-device small{font-size:11px;color:var(--text-muted)}
.remote-paired-device button{display:grid;place-items:center;flex-shrink:0;width:36px;height:36px;background:none;border:0;border-radius:6px;color:var(--text-muted)}
.remote-paired-device button:hover{background:var(--bg-hover);color:var(--text-primary)}
.remote-pair-footer{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;flex-shrink:0;gap:12px;min-height:48px;padding:9px 23px;border-top:1px solid var(--border-hair);background:var(--surface-2)}
.remote-help-toggle{display:inline-flex;align-items:center;gap:6px;min-height:30px;padding:0;background:none;border:0;color:var(--text-muted);font-size:11px}
.remote-help-toggle:hover{color:var(--text-primary)}
.remote-pair-footer>span{display:flex;align-items:center;gap:6px;font-size:11px;color:var(--text-muted)}
.remote-error{margin:0;padding:12px 23px;font-size:12px;line-height:1.6;color:var(--status-live);border-top:1px solid var(--border-hair);overflow-wrap:anywhere;flex-shrink:0}
@media(max-width:620px){
  .remote-pair-layout{grid-template-columns:1fr}.remote-pair-intro{display:grid;grid-template-columns:minmax(0,1fr) 100px;column-gap:16px;padding:18px 23px;border-right:0;border-bottom:1px solid var(--border-hair)}
  .remote-pair-art{grid-column:2;grid-row:1/3;width:100px;height:110px;margin:0}.remote-pair-intro h2{grid-column:1;grid-row:1;font-size:20px;margin:0 0 8px}.remote-pair-intro h2 br{display:none}.remote-intro-copy{grid-column:1;grid-row:2;font-size:11px;max-width:none}
  .remote-network{grid-column:1/-1;padding-top:16px}.remote-network>p{margin:5px 0 0}.remote-inline-link{margin-left:0}
  .remote-pair-main{padding:23px}.remote-device-field{margin-top:21px}.remote-permissions{margin-top:20px}.remote-pair-primary,.remote-pair-secondary{min-height:44px}
}
@media(max-width:380px){.remote-pair-intro{grid-template-columns:minmax(0,1fr) 78px;padding:16px 18px;gap:12px}.remote-pair-art{width:78px;height:96px}.remote-pair-main{padding:21px 18px}.remote-pair-header{padding-left:18px}.remote-pair-footer,.remote-paired-list{padding-left:18px;padding-right:18px}}
@media(max-height:600px) and (min-width:621px){.remote-pair-art{height:150px;margin-bottom:18px}.remote-pair-intro,.remote-pair-main{padding-top:18px;padding-bottom:18px}.remote-pair-header{padding-top:15px;padding-bottom:15px}}
@media(pointer:coarse){.remote-network-choice button{min-height:44px}.remote-pair-back,.remote-paired-device button{min-width:44px;min-height:44px}.remote-help-toggle,.remote-inline-link{min-height:44px}.remote-device-field>input{font-size:16px}}
@media(prefers-reduced-motion:reduce){.remote-permission-switch,.remote-permission-switch:after{transition:none}}
</style>
