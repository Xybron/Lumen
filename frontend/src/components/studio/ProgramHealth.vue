<script setup lang="ts">
import { computed, onBeforeUnmount, ref, shallowRef, watch } from 'vue';
import { Activity, ClipboardCopy, RefreshCw } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { studioApi, type RendererDiagnostics } from '@/lib/studio/api';
import { buildHealthReport } from '@/lib/studio/health-report';
import { SMOOTH_CAMERA_FPS, type InputHealthSample } from '@/lib/studio/input-health';
import { useStudioStore } from '@/stores/studio';
import { useBroadcastStore } from '@/stores/broadcast';
import type { BroadcastIncident } from '../../../../shared/broadcast';
import { Notice } from '@/components/ui/notice';

const studio = useStudioStore(), broadcast = useBroadcastStore();
const open = ref(false), loading = ref(false), updated = ref(''), error = ref('');
const renderer = shallowRef<RendererDiagnostics | null>(null);
const lastFailure = shallowRef<BroadcastIncident | null>(null);
const failureLabels = { 'input-stalled': 'The local stream encoder stopped draining media.', 'input-backlog': 'The local stream input queue filled up.',
  'encoder-exit': 'The local stream encoder stopped.', 'source-stalled': 'The Program stream feed was interrupted.', 'destinations-failed': 'All selected destinations lost their connections.' };
const encoderErrors = { protocol: 'Encoder transport unavailable', certificate: 'Certificate verification failed', 'publish-rejected': 'Publishing rejected', network: 'Connection failed',
  encoder: 'Codec initialization failed', input: 'Media could not be decoded', storage: 'Storage full', backpressure: 'Output could not keep up', unknown: 'No specific codec error was reported' };
const timing = computed(() => renderer.value?.timing);
// What this computer captured, when the camera is connected here.
function localCamera(sample: InputHealthSample | undefined) {
  if (!sample) return '';
  const parts = [sample.width && sample.height ? `Format ${sample.width} × ${sample.height}${sample.formatFps ? ` at ${Math.round(sample.formatFps * 10) / 10} fps` : ''}` : ''];
  if (sample.cameraFps !== undefined) parts.push(`camera delivering ${Math.round(sample.cameraFps)} fps`);
  if (sample.sentFps !== undefined) parts.push(`sending ${Math.round(sample.sentFps)} fps`);
  return parts.filter(Boolean).join(' · ');
}
const cameras = computed(() => (studio.state?.sources ?? []).filter(source => source.kind === 'camera').map(source => {
  const peer = renderer.value?.peers.find(peer => peer.key === 'in:' + source.id);
  const video = peer?.stats.find(stat => stat.type === 'inbound-rtp' && stat.kind === 'video');
  const fps = video?.framesPerSecond;
  return { id: source.id, name: source.name, label: fps !== undefined ? Math.round(fps) + ' fps received'
    : peer?.state === 'connected' ? 'Frame rate unavailable' : 'No connected feed', freezes: video?.freezeCount,
    local: localCamera(studio.inputHealth[source.id]),
    warning: studio.inputWarnings[source.id]?.message ?? (fps !== undefined && fps < SMOOTH_CAMERA_FPS
      ? `Below ${SMOOTH_CAMERA_FPS} fps, movement looks choppy on every screen and in the stream. Open this camera’s Source settings on the computer it is plugged into to see why.` : '') };
}));
const destinations = computed(() => {
  const session = broadcast.snapshot?.session;
  return session ? [...session.destinations, session.watch].filter(sink => !['disabled', 'unconfigured'].includes(sink.state)) : [];
});
async function copyReport() {
  const outputs = studio.state?.outputs ?? [];
  const report = buildHealthReport({ renderer: renderer.value, lastStreamFailure: lastFailure.value,
    sources: studio.state?.sources ?? [], outputs, local: studio.inputHealth, warnings: studio.inputWarnings,
    destinations: destinations.value.map(sink => ({ id: sink.id, state: sink.state, retries: sink.retries })),
    platform: navigator.platform, userAgent: navigator.userAgent });
  try { await navigator.clipboard.writeText(JSON.stringify(report, null, 2)); toast.success('Program health report copied. Paste it into your message.'); }
  catch { toast.error('Clipboard access is unavailable. Try again with Lumen in front.'); }
}
const sinkLabels = { youtube: 'YouTube', facebook: 'Facebook', instagram: 'Instagram', watch: 'Lumen Watch' };
const sinkStates = { live: 'Sending', retrying: 'Reconnecting', connecting: 'Connecting', stopped: 'Stopped', error: 'Interrupted', disabled: 'Off', unconfigured: 'Off' };
let request: AbortController | undefined;
async function refresh() {
  request?.abort();
  const controller = new AbortController();
  request = controller; error.value = ''; loading.value = true;
  try {
    const data = await studioApi.diagnostics(controller.signal);
    if (controller.signal.aborted) return;
    renderer.value = data.renderer;
    lastFailure.value = data.broadcast?.lastFailure ?? null;
    updated.value = new Date().toLocaleTimeString();
    if (!data.renderer?.timing) error.value = 'Program timing is unavailable. Check that the engine is running.';
  } catch {
    if (!controller.signal.aborted) error.value = 'Could not read the engine. Try refreshing.';
  } finally { if (!controller.signal.aborted) loading.value = false; }
}
watch(open, value => { if (value) void refresh(); else { request?.abort(); renderer.value = null; lastFailure.value = null; updated.value = ''; } });
onBeforeUnmount(() => request?.abort());
</script>

<template>
  <Dialog v-model:open="open">
    <DialogTrigger as-child><slot name="trigger"><button type="button"><Activity :size="12" />Program health</button></slot></DialogTrigger>
    <DialogContent class="studio-dialog sm:max-w-[440px]">
      <DialogHeader><DialogTitle>Program health</DialogTitle><DialogDescription>Compare the camera input, Program picture and stream connection.</DialogDescription></DialogHeader>
      <Notice v-if="error" :message="error" />
      <div class="health-content">
      <section v-if="lastFailure" class="health-last-failure" aria-label="Last stream interruption">
        <h3>Last stream interruption</h3>
        <p>{{ failureLabels[lastFailure.reason] }}</p>
        <small>{{ new Date(lastFailure.at).toLocaleString() }} · {{ lastFailure.profile }} · {{ lastFailure.destinations }} destinations</small>
        <p>{{ encoderErrors[lastFailure.encoderFailure] }}</p>
        <small>Longest input wait: {{ (lastFailure.maxInputWaitMs / 1000).toFixed(1) }} s · Queued: {{ (lastFailure.queuedBytes / 1048576).toFixed(1) }} MB</small>
      </section>
      <div v-if="timing" class="health-readings">
        <section><h3>Program rendering</h3>
          <p>{{ timing.fps }} fps <small>Target 30 fps</small></p>
          <p>{{ timing.pauses }} {{ timing.pauses === 1 ? 'pause' : 'pauses' }} of 100 ms or more since engine start</p>
          <small v-if="timing.lastPauseAt">Last at {{ new Date(timing.lastPauseAt).toLocaleTimeString() }} · Longest {{ timing.longestPauseMs }} ms</small>
        </section>
        <section v-if="cameras.length"><h3>Camera inputs</h3>
          <div v-for="camera in cameras" :key="camera.id" class="health-camera" data-testid="health-camera">
            <p><b>{{ camera.name }}</b> · {{ camera.label }}<small v-if="camera.freezes !== undefined"> · {{ camera.freezes }} freezes on this connection</small></p>
            <small v-if="camera.local">This computer: {{ camera.local }}</small>
            <p v-if="camera.warning" class="health-warning" role="status">{{ camera.warning }}</p>
          </div>
        </section>
        <section v-if="destinations.length"><h3>Stream connections</h3>
          <p v-for="sink in destinations" :key="sink.id"><b>{{ sinkLabels[sink.id] }}</b> · {{ sinkStates[sink.state] }}<small> · {{ sink.retries }} retries</small></p>
        </section>
      </div>
      </div>
      <div class="health-footer"><small>{{ loading ? 'Reading engine…' : updated ? 'Engine checked at ' + updated : '' }}</small>
        <div class="health-actions">
          <button type="button" class="s-button" :disabled="loading" title="Copy these readings and the engine’s video details to share for troubleshooting" @click="copyReport"><ClipboardCopy :size="13" />Copy report</button>
          <button type="button" class="s-button" :disabled="loading" @click="refresh"><RefreshCw :size="13" />Refresh</button>
        </div>
      </div>
    </DialogContent>
  </Dialog>
</template>

<style scoped>
.health-content { display: grid; gap: 14px; max-height: 55dvh; overflow-y: auto; }
.health-readings { display: grid; gap: 14px; font-size: 13px; }
.health-last-failure { font-size: 13px; line-height: 1.6; border: 1px solid #ce917235; border-radius: 6px; padding: 12px; }
.health-last-failure h3 { font-weight: 600; }
.health-last-failure small { color: var(--text-muted); }
.health-readings section { border-top: 1px solid #ffffff18; padding-top: 10px; }
.health-readings h3 { font-weight: 600; margin-bottom: 4px; }
.health-readings p { margin-top: 3px; overflow-wrap: anywhere; }
.health-readings small, .health-footer small { color: var(--text-muted); }
.health-footer { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.health-actions { display: flex; gap: 8px; }
.health-camera + .health-camera { margin-top: 8px; }
.health-warning { color: #d5a58b; line-height: 1.5; }
</style>
