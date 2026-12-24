<script setup lang="ts">
import EmptyStateIcon from '@/components/empty-state/EmptyStateIcon.vue';
import FacetMark from '@/components/shell/FacetMark.vue';
import { SkeletonIndicator } from '@/components/ui/skeleton';
import { onBeforeUnmount, onMounted, computed, ref, watch } from 'vue';
import { BookOpen, Circle, Layers, Link2, LockKeyhole, LogOut, Mic, Radio, ShieldCheck, SlidersHorizontal, Volume2, VolumeX, Wifi, WifiOff, Smartphone, Settings2, Check } from 'lucide-vue-next';
import { useMobileController } from '@/lib/mobile/controller';
import { useConfirmation } from '@/composables/useConfirmation';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import RemoteSceneControl from '@/components/mobile/RemoteSceneControl.vue';
import RemoteChannelControl from '@/components/mobile/RemoteChannelControl.vue';
import '@/styles/mobile-controller.css';
import { Notice } from '@/components/ui/notice';
const controller = useMobileController(), { confirmAction } = useConfirmation();
const { snapshot, session, busy, loading, error, fresh, canControl, leaseOwned, connection } = controller;
const tab = ref<'live' | 'channels' | 'audio'>('live'), channelsVisited = ref(false), installOpen = ref(false);
watch(tab, value => { if (value === 'channels') channelsVisited.value = true; });
const code = ref(''), deviceName = ref(''), pairingFromLink = ref(false);
const fragment = new URLSearchParams(location.hash.slice(1));
if (fragment.has('pair')) { code.value = fragment.get('pair') ?? ''; pairingFromLink.value = true; history.replaceState(history.state, '', location.pathname + location.search); }
const permissions = computed(() => snapshot.value?.device.permissions ?? session.value?.device?.permissions);
// Open on something this device may use.
watch(permissions, (value, before) => { if (value && !before && !value.studio && tab.value === 'live') tab.value = value.channels ? 'channels' : value.audio ? 'audio' : 'live'; }, { immediate: true });
const main = computed(() => snapshot.value?.mainAudio ?? null), volume = ref(100);
let volumeSource: string | null = null;
const mainIssue = computed(() => !main.value ? 'No Main audio selected' : main.value.masterMuted ? 'Output muted in Studio' : main.value.muted ? 'Main muted' : ['missing', 'error', 'disconnected'].includes(main.value.status) ? 'Input disconnected' : main.value.status === 'ready' ? 'Input ready' : 'Waiting for input');
watch(() => main.value?.volume, value => { volume.value = Math.round((value ?? 1) * 100); });
async function pair() { await controller.pair(code.value, deviceName.value); if (session.value?.paired) { code.value = ''; pairingFromLink.value = false; } }
async function takeControl() {
  const other = snapshot.value?.lease;
  if (other && !leaseOwned.value && !await confirmAction({ title: 'Take over device control?', description: `${other.name} currently has device control. The main operator can still use Studio.`, confirmLabel: 'Take control', tone: 'live' })) return;
  await controller.lease(!!other && !leaseOwned.value);
}
async function releaseControl() { await controller.release(); installOpen.value = false; }
async function disconnect() {
  if (await confirmAction({ title: 'Disconnect this device?', description: 'Your station keeps running. Use a new pairing code to reconnect.', confirmLabel: 'Disconnect' })) { await controller.disconnect(); installOpen.value = false; }
}
async function setVolume() {
  const current = main.value, intended = Math.max(0, Math.min(1, volume.value / 100)), startedOn = volumeSource; volumeSource = null;
  if (!current || !canControl.value || !permissions.value?.audio) { volume.value = Math.round((current?.volume ?? 1) * 100); return; }
  if (startedOn && startedOn !== current.sourceId) { volume.value = Math.round(current.volume * 100); error.value = 'Main audio changed in Studio. Review the new input before adjusting its volume.'; return; }
  await controller.command({ type: 'main-audio', volume: intended });
}
const viewportHeight = ref(window.visualViewport?.height ?? innerHeight), keyboardOpen = ref(false);
function viewport() { viewportHeight.value = window.visualViewport?.height ?? innerHeight; keyboardOpen.value = !!window.visualViewport && innerHeight - window.visualViewport.height > 100 && document.activeElement instanceof HTMLInputElement; }
const headElements: HTMLElement[] = [];
let previousTitle = '';
onMounted(() => {
  previousTitle = document.title; document.title = 'Lumen Remote';
  for (const [name, content] of [['apple-mobile-web-app-capable', 'yes'], ['apple-mobile-web-app-title', 'Lumen Remote'], ['apple-mobile-web-app-status-bar-style', 'black-translucent']]) { const el = document.createElement('meta'); el.name = name; el.content = content; document.head.append(el); headElements.push(el); }
  for (const [rel, href] of [['manifest', '/remote.webmanifest'], ['apple-touch-icon', '/remote-icon.png']]) { const el = document.createElement('link'); el.rel = rel; el.href = href; document.head.append(el); headElements.push(el); }
  window.visualViewport?.addEventListener('resize', viewport); window.addEventListener('resize', viewport); document.addEventListener('focusin', viewport); document.addEventListener('focusout', viewport);
});
onBeforeUnmount(() => { for (const el of headElements) el.remove(); document.title = previousTitle; window.visualViewport?.removeEventListener('resize', viewport); window.removeEventListener('resize', viewport); document.removeEventListener('focusin', viewport); document.removeEventListener('focusout', viewport); });
</script>

<template>
  <div class="mobile-controller remote-app" :class="{ 'remote-keyboard': keyboardOpen }" :style="{ height: `${viewportHeight}px` }" data-testid="mobile-controller">
    <header class="mobile-header">
      <div class="mobile-brand"><FacetMark /><b>lumen <span>Remote</span></b></div>
      <span class="mobile-connection" :class="{ connected: fresh, disconnected: !fresh }" role="status" :aria-label="connection"><Wifi v-if="fresh" :size="15" /><WifiOff v-else :size="15" /><span>{{ connection }}</span></span>
      <button v-if="session?.paired" class="mobile-button compact remote-lease-button" :class="{ 'has-control': leaseOwned }" :disabled="busy || !fresh" @click="leaseOwned ? installOpen = true : takeControl()"><Check v-if="leaseOwned" :size="15" />{{ leaseOwned ? 'In control' : snapshot?.lease ? 'Take over' : 'Take control' }}</button>
      <button class="remote-icon-button" aria-label="Remote device options" @click="installOpen = true"><Settings2 :size="20" /></button>
    </header>
    <main v-if="loading && !session" class="mobile-pair-screen"><SkeletonIndicator />Connecting to your station…</main>
    <main v-else-if="!session?.paired" class="mobile-pair-screen"><div class="mobile-pair-icon"><LockKeyhole :size="28" /></div><h1>Lumen Remote</h1><p>Your scenes and channels, ready to control. Create a pairing in <b>Studio → Remote control</b>.</p><form class="mobile-pair-form" data-mobile-private @submit.prevent="pair"><label>Device name<input v-model="deviceName" name="deviceName" autocomplete="off" maxlength="60" placeholder="e.g. Switching iPad" /></label><label>{{ pairingFromLink ? 'Pairing code from your link' : 'One-time pairing code' }}<input v-model="code" name="code" autocomplete="off" autocapitalize="off" spellcheck="false" maxlength="160" required placeholder="Paste your pairing code" data-team-private /></label><Notice v-if="error" class="mobile-error" :message="error" /><button class="mobile-button primary" :disabled="busy || !code.trim()"><SkeletonIndicator v-if="busy" /><Link2 v-else :size="17" />Pair this device</button></form><button class="remote-install-link" @click="installOpen = true"><Smartphone :size="16" />Use as a Home Screen app</button><small class="mobile-privacy"><ShieldCheck :size="15" />No additional Lumen account required.</small></main>
    <template v-else>
      <div class="mobile-station-strip"><span><i :class="{ running: snapshot?.engine.state === 'running' }" />{{ snapshot?.engine.state === 'running' ? 'Studio ready' : snapshot?.engine.state === 'starting' ? 'Studio starting' : 'Engine offline' }}</span><span class="remote-control-state">{{ leaseOwned ? 'You control this station' : snapshot?.lease ? `${snapshot.lease.name} has device control` : 'Monitor only' }}</span><div><span v-if="snapshot?.engine.recording"><Circle :size="8" fill="currentColor" />REC</span><span v-if="snapshot?.engine.streaming"><Radio :size="12" />Live</span></div></div>
      <Notice v-if="!fresh" class="mobile-offline-banner" tone="warning" title="Controls paused" message="Reconnecting. Actions will not be replayed." />
      <Notice v-if="error" class="mobile-error mobile-inline-error" :message="error"><template #actions><button type="button" @click="error = ''">Dismiss</button></template></Notice>
      <main class="mobile-content"><RemoteSceneControl v-show="tab === 'live'" :active="tab === 'live'" :snapshot="snapshot" :fresh="fresh" :can-control="canControl" :lease-owned="leaseOwned" @command="controller.command" /><RemoteChannelControl v-if="channelsVisited" v-show="tab === 'channels'" :snapshot="snapshot" :fresh="fresh" :can-control="canControl" :active="tab === 'channels'" :command="controller.command" />
        <section v-if="tab === 'audio'" class="remote-audio-scroll" aria-label="Main audio control">
          <div class="mobile-page-heading"><div><span class="mobile-eyebrow">Across every scene</span><h1>Main audio</h1></div><SlidersHorizontal :size="23" /></div>
          <p class="mobile-section-help">Adjust the Main input here. Choose inputs and manage the full mix in Studio.</p>
          <p v-if="!permissions?.audio" class="mobile-permission-note"><LockKeyhole :size="16" />This device has no audio control permission.</p>
          <article v-if="main" class="mobile-audio-card">
            <div class="remote-audio-signal">
              <div class="mobile-audio-source"><span class="mobile-source-icon"><Mic :size="24" /></span><div><small>MAIN INPUT</small><h2>{{ main.name }}</h2><p :class="{ warning: mainIssue !== 'Input ready' }">{{ mainIssue }}</p></div></div>
              <div class="mobile-level-meter" role="meter" aria-label="Main audio signal level" :aria-valuenow="Math.round(main.level * 100)" aria-valuemin="0" aria-valuemax="100"><span :style="{ width: `${Math.min(100, Math.max(0, main.level * 100))}%` }" /></div>
              <div class="mobile-meter-label"><span>Input signal</span><span>{{ fresh ? 'Current station level' : 'Last received level' }}</span></div>
            </div>
            <div class="remote-audio-fader">
              <button class="mobile-button mobile-mute-button" :class="{ muted: main.muted }" :disabled="!canControl || !permissions?.audio" @click="controller.command({ type: 'main-audio', muted: !main.muted })"><VolumeX v-if="main.muted" :size="22" /><Volume2 v-else :size="22" />{{ main.muted ? 'Unmute Main' : 'Mute Main' }}</button>
              <label class="mobile-volume-label" for="remote-main-volume"><span>Main input volume</span><b>{{ volume }}%</b></label><input id="remote-main-volume" v-model.number="volume" class="mobile-volume-slider" type="range" min="0" max="100" step="1" :aria-valuetext="`${volume}%`" :disabled="!canControl || !permissions?.audio" @pointerdown="volumeSource = main.sourceId" @keydown="volumeSource = main.sourceId" @change="setVolume" />
            </div>
            <div v-if="main.masterMuted" class="mobile-permission-note"><VolumeX :size="17" />The output is muted in Studio. Unmuting Main will not override the output mute.</div>
          </article>
          <div v-else-if="permissions?.audio" class="mobile-empty mobile-empty-audio"><EmptyStateIcon subject="audio" /><h2>No Main input selected</h2><p>Set Main audio in Studio’s Audio mixer. This device will never choose an input automatically.</p></div>
        </section>
      </main>
      <nav class="mobile-bottom-nav" aria-label="Remote controls"><button v-for="item in ([{ id: 'live', label: 'Multiview', icon: Layers }, { id: 'channels', label: 'Channels', icon: BookOpen }, { id: 'audio', label: 'Audio', icon: Volume2 }] as const)" :key="item.id" :class="{ selected: tab === item.id }" :aria-current="tab === item.id ? 'page' : undefined" @click="tab = item.id"><component :is="item.icon" :size="19" /><span>{{ item.label }}</span></button></nav>
    </template>
    <Dialog :open="installOpen" @update:open="installOpen = $event">
      <DialogContent class="remote-install-dialog" :workspace-controls="false">
        <DialogHeader><DialogTitle>{{ session?.paired ? 'This remote' : 'Lumen Remote' }}</DialogTitle><DialogDescription>{{ session?.paired ? 'Your connection and access to this station.' : 'Keep your station controls within reach.' }}</DialogDescription></DialogHeader>
        <section v-if="session?.paired" class="remote-device-summary">
          <div><Smartphone :size="22" /><div><strong>{{ session.device?.name || 'This device' }}</strong><span>{{ connection }} · {{ leaseOwned ? 'In control' : 'Monitor only' }}</span></div></div>
          <p>{{ leaseOwned ? 'You can send live changes. The main operator can still use Studio.' : 'Browse and prepare freely. Take control when you are ready to send changes.' }}</p>
          <ul aria-label="Device permissions"><li v-for="item in ([{ key: 'studio', label: 'Scene switching' }, { key: 'channels', label: 'Channel controls' }, { key: 'audio', label: 'Main audio' }] as const)" :key="item.key"><Check v-if="permissions?.[item.key]" :size="15" /><LockKeyhole v-else :size="15" />{{ item.label }}<span>{{ permissions?.[item.key] ? 'Allowed' : 'Not enabled' }}</span></li></ul>
          <button v-if="leaseOwned" class="mobile-button" :disabled="busy || !fresh" @click="releaseControl">Release control</button>
        </section>
        <details class="remote-install-help" :open="!session?.paired"><summary><Smartphone :size="18" />Add to Home Screen</summary><ol><li>On iPhone or iPad, open this page in Safari.</li><li>Use Share → Add to Home Screen. Enable “Open as Web App” if shown, then tap Add.</li><li>Open Lumen Remote from the new icon and pair it with your station.</li></ol><p>On Android, use your browser’s Install app option when available.</p></details>
        <p class="remote-device-help">Keep this device connected to your station’s network. Live actions are never saved for later delivery.</p>
        <button v-if="session?.paired" class="mobile-button remote-disconnect" :disabled="busy" @click="disconnect"><LogOut :size="17" />Disconnect device</button>
      </DialogContent>
    </Dialog>
  </div>
</template>
