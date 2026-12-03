<script setup lang="ts">
import EmptyStateIcon from '@/components/empty-state/EmptyStateIcon.vue';
import { LoadingSkeleton, Skeleton, SkeletonIndicator } from '@/components/ui/skeleton';
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue';
import { Aperture, ArrowLeft, ArrowUpRight, Check, ChevronDown, Copy, CircleAlert, CircleCheck, CircleDot, CircleOff, Facebook, Film, Instagram, Radio, RefreshCw, Settings2, ShieldCheck, Square, Volume2, VolumeX, X, Youtube } from 'lucide-vue-next';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import StudioMonitor from '@/components/studio/StudioMonitor.vue';
import { useBroadcastStore } from '@/stores/broadcast';
import { useIdentityStore } from '@/stores/identity';
import type { BroadcastDestinationId, BroadcastProfile, BroadcastSinkState } from '../../../../shared/broadcast';
import { PROGRAM_MONITOR_OUTPUT_ID } from '../../../../shared/program-monitor.js';
import '@/styles/broadcast.css';

const broadcast = useBroadcastStore(), identity = useIdentityStore();
const phase = ref<'main' | 'start' | 'stop'>('main');
const recordWithStream = ref(false), stopRecording = ref(false), title = ref(''), saved = ref(false), readinessExpanded = ref(false);
const panelBody = ref<HTMLElement | null>(null), stepHeading = ref<HTMLElement | null>(null);
const formBaseline = ref(''), previewReady = ref(false), copyMessage = ref('');
const expandedDestination = ref<BroadcastDestinationId | 'watch' | null>(null);
const socialIds = ['youtube', 'facebook', 'instagram'] as const;
const socialNames = { youtube: 'YouTube', facebook: 'Facebook', instagram: 'Instagram' };
const socialIcons = { youtube: Youtube, facebook: Facebook, instagram: Instagram };
const form = reactive({ profile: '720p' as BroadcastProfile, youtube: { enabled: false, streamKey: '', clearKey: false }, facebook: { enabled: false, streamKey: '', clearKey: false }, instagram: { enabled: false, streamUrl: '', streamKey: '', clearKey: false }, watchEnabled: false });
let detach: (() => void) | undefined;
onMounted(() => { detach = broadcast.attach(); });
onBeforeUnmount(() => { detach?.(); clearSecrets(); });
const config = computed(() => broadcast.snapshot?.config), preflight = computed(() => broadcast.snapshot?.preflight);
const localWatch = computed(() => broadcast.snapshot?.mode === 'local-watch');
const production = computed(() => broadcast.snapshot?.production);
const recordingRunning = computed(() => !!production.value?.recording && ['starting', 'recording'].includes(production.value.recording.status));
const recordingFinishing = computed(() => !!production.value?.recording && ['stopping', 'finalizing'].includes(production.value.recording.status));
const recordingInProgress = computed(() => recordingRunning.value || recordingFinishing.value);
const willStartRecording = computed(() => !recordingInProgress.value && recordWithStream.value);
const recordingEmphasis = computed(() => recordingInProgress.value || !broadcast.active && willStartRecording.value);
const recordingLabel = computed(() => recordingFinishing.value ? 'Recording is finishing' : recordingRunning.value ? broadcast.active ? 'Recording on this station' : 'Current recording continues' : !broadcast.active && willStartRecording.value ? 'Recording will start' : 'Recording off');
const recordingSummary = computed(() => recordingFinishing.value ? 'The current recording is finishing' : recordingRunning.value ? broadcast.active ? 'Recording on this station' : 'Your current recording will continue' : willStartRecording.value ? 'Recording will start on this station' : 'No local recording');
const recordingDescription = computed(() => recordingFinishing.value ? 'The current files are being saved. This stream will not start another recording.' : recordingRunning.value ? 'Program video and Main audio are saved separately. No second recording will be created.' : willStartRecording.value ? 'Program video and Main audio will be saved separately on this station.' : 'No video or audio files will be saved on this station.');
const startLabel = computed(() => recordingRunning.value ? 'Go live · keep recording' : recordingFinishing.value ? 'Go live without new recording' : willStartRecording.value ? 'Go live & record' : 'Go live without recording');
const stopLabel = computed(() => recordingRunning.value && stopRecording.value ? 'End stream & recording' : 'End stream only');
const configFor = (id: BroadcastDestinationId) => config.value?.destinations.find(value => value.id === id);
const settingsDisabled = computed(() => !identity.me?.isAdmin || broadcast.active || !!broadcast.busy);
function clearSecrets() { for (const id of socialIds) { form[id].streamKey = ''; form[id].clearKey = false; } }
function formState() { return JSON.stringify({ profile: form.profile, watchEnabled: form.watchEnabled, youtube: form.youtube.enabled, facebook: form.facebook.enabled, instagram: form.instagram.enabled, instagramUrl: form.instagram.streamUrl }); }
function hydrate() {
  if (!config.value) return;
  form.profile = config.value.profile; form.watchEnabled = config.value.watch.enabled;
  for (const id of socialIds) form[id].enabled = !!configFor(id)?.enabled;
  form.instagram.streamUrl = configFor('instagram')?.streamUrl ?? '';
  clearSecrets(); formBaseline.value = formState();
}
const dirty = computed(() => !!formBaseline.value && (formState() !== formBaseline.value || socialIds.some(id => !!form[id].streamKey || form[id].clearKey)));
watch(() => broadcast.open, open => {
  phase.value = 'main'; saved.value = false; copyMessage.value = ''; readinessExpanded.value = false; expandedDestination.value = null;
  if (open) { recordWithStream.value = false; title.value = ''; stopRecording.value = false; hydrate(); void broadcast.refresh(); }
  else { clearSecrets(); previewReady.value = false; }
});
// Polling updates runtime state, never an unfinished destination or key edit.
watch(config, () => { if (!formBaseline.value || !dirty.value) hydrate(); });
watch(dirty, value => { if (value) saved.value = false; });
watch([() => identity.me?.id, () => identity.me?.isAdmin], () => { clearSecrets(); formBaseline.value = ''; title.value = ''; recordWithStream.value = false; phase.value = 'main'; expandedDestination.value = null; });
// Recording consent belongs to one attempt, never to a saved station default.
watch(() => broadcast.active, (active, wasActive) => { if (wasActive && !active) { recordWithStream.value = false; title.value = ''; } });
watch(phase, async () => { await nextTick(); panelBody.value?.scrollTo({ top: 0 }); stepHeading.value?.focus({ preventScroll: true }); });
const states: Record<BroadcastSinkState, string> = { disabled: 'Off', unconfigured: 'Not configured', connecting: 'Connecting', live: 'Sending', retrying: 'Reconnecting', stopped: 'Stopped', error: 'Needs attention' };
function draftEnabled(id: BroadcastDestinationId | 'watch') { return id === 'watch' ? form.watchEnabled : form[id].enabled; }
function changeEnabled(id: BroadcastDestinationId | 'watch', event: Event) {
  if (settingsDisabled.value) return;
  const enabled = (event.target as HTMLInputElement).checked;
  if (id === 'watch') form.watchEnabled = enabled; else form[id].enabled = enabled;
  const configured = id === 'watch' ? config.value?.watch.configured : configFor(id)?.configured;
  if (enabled && !configured) expandedDestination.value = id;
}
const destinations = computed(() => ([...socialIds, 'watch'] as const).map(id => {
  const enabled = id === 'watch' ? !!config.value?.watch.enabled : !!configFor(id)?.enabled;
  const configured = id === 'watch' ? !!config.value?.watch.configured : !!configFor(id)?.configured;
  const sink = id === 'watch' ? broadcast.snapshot?.session?.watch : broadcast.snapshot?.session?.destinations.find(value => value.id === id);
  const state = sink?.state ?? (!enabled ? 'disabled' : configured ? 'stopped' : 'unconfigured');
  const hasKey = id !== 'watch' && (configFor(id)?.hasKey ?? configured);
  const urlChanged = id === 'instagram' && form.instagram.streamUrl !== (configFor(id)?.streamUrl ?? '');
  const pending = urlChanged || draftEnabled(id) !== enabled || id !== 'watch' && (!!form[id].streamKey || form[id].clearKey);
  const draftConfigured = id === 'watch' ? configured : !form[id].clearKey && (!!form[id].streamKey.trim() || hasKey) && (id !== 'instagram' || !!form.instagram.streamUrl.trim());
  const idleLabel = !draftEnabled(id) ? 'Off' : draftConfigured ? 'Ready' : 'Setup needed';
  const showRuntime = broadcast.active || state === 'error' && enabled && !pending;
  return { id, name: id === 'watch' ? 'Lumen Watch' : socialNames[id], icon: id === 'watch' ? Aperture : socialIcons[id], enabled, configured, hasKey, state, pending, error: sink?.error, retries: sink?.retries ?? 0,
    label: showRuntime ? id === 'watch' && state === 'live' ? 'Live view ready' : states[state] : idleLabel,
    tone: showRuntime ? state : !draftEnabled(id) ? 'disabled' : draftConfigured ? 'ready' : 'unconfigured' };
}));
const watchUrl = computed(() => {
  const value = broadcast.snapshot?.session?.watch.publicUrl || config.value?.watch.publicUrl;
  if (!value) return '';
  try { const url = new URL(value, location.origin); return ['http:', 'https:'].includes(url.protocol) ? url.href : ''; } catch { return ''; }
});
const enabledNames = computed(() => destinations.value.filter(value => value.enabled).map(value => value.name).join(', '));
const enabledCount = computed(() => destinations.value.filter(value => value.enabled).length);
const checkState = (check: { ok: boolean; severity?: string }) => check.ok ? 'ready' : check.severity === 'error' ? 'error' : check.severity === 'warning' || check.severity === 'info' || preflight.value?.ready ? 'warning' : 'error';
const attentionChecks = computed(() => preflight.value?.checks.filter(check => !check.ok && check.severity !== 'info') ?? []);
const detailChecks = computed(() => preflight.value?.checks.filter(check => check.ok || check.severity === 'info') ?? []);
const passedCount = computed(() => preflight.value?.checks.filter(check => check.ok).length ?? 0);
const readinessLabel = computed(() => broadcast.active ? 'Stream needs attention' : dirty.value ? 'Setup has unsaved changes' : !enabledCount.value ? 'Choose a destination' : preflight.value?.ready ? attentionChecks.value.length ? 'Ready, with a reminder' : 'Ready to go live' : 'Setup needs attention');
watch(watchUrl, () => { copyMessage.value = ''; });
watch(() => production.value?.engineState, () => { previewReady.value = false; });
async function copyWatchLink() { if (!watchUrl.value) return; try { await navigator.clipboard.writeText(watchUrl.value); copyMessage.value = 'Watch link copied.'; } catch { copyMessage.value = 'Copy is unavailable in this browser. Open Watch and copy its address.'; } }
async function saveSettings() {
  if (settingsDisabled.value || !dirty.value) return;
  const success = await broadcast.save({ profile: form.profile, watch: { enabled: form.watchEnabled }, destinations: socialIds.map(id => ({ id, enabled: form[id].enabled, ...(id === 'instagram' ? { streamUrl: form.instagram.streamUrl.trim() } : {}), ...(!form[id].clearKey && form[id].streamKey.trim() ? { streamKey: form[id].streamKey.trim() } : {}), ...(form[id].clearKey ? { clearKey: true } : {}) })) });
  if (success) { hydrate(); saved.value = true; }
}
async function prepareStart() { if (broadcast.busy || dirty.value) return; saved.value = false; const checks = await broadcast.check(); if (checks) phase.value = 'start'; }
async function start() { if (broadcast.busy || broadcast.offlineBlocked || !preflight.value?.ready || dirty.value) return; if (await broadcast.start(willStartRecording.value, willStartRecording.value ? title.value : undefined)) { recordWithStream.value = false; title.value = ''; phase.value = 'main'; } }
async function stop() { if (await broadcast.stop(recordingRunning.value && stopRecording.value)) phase.value = 'main'; }
function prepareStop() { stopRecording.value = false; phase.value = 'stop'; }
function shortcuts(event: KeyboardEvent) { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey || event.altKey)) { event.preventDefault(); event.stopPropagation(); } }
</script>

<template>
  <Dialog :open="broadcast.open && broadcast.canOperate" @update:open="value => { broadcast.open = value; }">
    <DialogContent class="broadcast-panel" :class="{ 'is-confirmation': phase !== 'main' }" :show-close-button="false" @keydown.capture="shortcuts">
      <header class="broadcast-panel-heading">
        <span class="broadcast-heading-icon"><Radio :size="19" :stroke-width="1.6" /></span>
        <div><DialogTitle>Go Live</DialogTitle><DialogDescription>{{ phase === 'start' ? 'Review what will happen before you start.' : phase === 'stop' ? 'Choose what to stop.' : broadcast.active ? 'Stream and recording status.' : 'Your Program picture. Your Main audio.' }}</DialogDescription></div>
        <span v-if="broadcast.active" class="broadcast-running"><i />{{ broadcast.snapshot?.session?.state === 'starting' ? 'Connecting' : broadcast.snapshot?.session?.state === 'stopping' ? 'Ending stream' : 'Stream active' }}</span>
        <button type="button" class="broadcast-icon" aria-label="Close Go Live controls" @click="broadcast.open = false"><X :size="17" /></button>
      </header>
      <p v-if="broadcast.notice" class="broadcast-notice-inline" :data-tone="broadcast.notice.tone" :role="broadcast.notice.tone === 'info' ? 'status' : 'alert'">
        <Radio v-if="broadcast.notice.tone === 'info'" :size="16" /><CircleAlert v-else :size="16" /><span><b>{{ broadcast.notice.label }}</b> · {{ broadcast.notice.message }}</span>
      </p>
      <aside v-if="localWatch" class="broadcast-local-notice" aria-label="Local Lumen Watch"><Aperture :size="15" aria-hidden="true" /><div><strong>Local Lumen Watch</strong><p>Watch is local to this computer. Enabled social destinations stream publicly when you publish in their live dashboard.</p></div></aside>
      <div ref="panelBody" class="broadcast-panel-body">
        <LoadingSkeleton v-if="broadcast.loading && !config" class="broadcast-workspace broadcast-skeleton" label="Connecting to this station…">
          <div class="broadcast-skeleton-column" aria-hidden="true"><Skeleton width="28%" :height="10" /><Skeleton height="auto" class="broadcast-skeleton-monitor" /><div v-for="n in 3" :key="n" class="broadcast-skeleton-row"><Skeleton :width="n === 2 ? '40%' : '60%'" :height="10" /><Skeleton :height="34" /></div></div>
          <div class="broadcast-skeleton-column" aria-hidden="true"><Skeleton width="38%" :height="12" /><Skeleton width="72%" :height="8" /><div v-for="n in 4" :key="n" class="broadcast-skeleton-card"><Skeleton :width="32" :height="32" :radius="8" /><div><Skeleton width="55%" :height="12" /><Skeleton width="32%" :height="8" /></div><Skeleton :width="30" :height="17" :radius="9" /></div></div>
        </LoadingSkeleton>
        <template v-else-if="config">
          <template v-if="phase === 'main'">
            <section class="broadcast-session-choice" aria-label="Recording for this stream">
              <fieldset v-if="!broadcast.active && !recordingInProgress" class="broadcast-mode-options" :disabled="!!broadcast.busy">
                <legend ref="stepHeading" tabindex="-1">For this stream</legend>
                <div class="broadcast-mode-grid">
                  <label class="broadcast-mode-choice" :class="{ selected: !recordWithStream }"><Radio :size="21" aria-hidden="true" /><span><strong>Stream only<em>Default</em></strong><small>No recording saved on this station.</small></span><input v-model="recordWithStream" type="radio" :value="false" name="broadcast-recording-mode" aria-label="Stream only" /></label>
                  <label class="broadcast-mode-choice" :class="{ selected: recordWithStream }"><CircleDot :size="21" aria-hidden="true" /><span><strong>Stream + record</strong><small>Save Program video and Main audio.</small></span><input v-model="recordWithStream" type="radio" :value="true" name="broadcast-recording-mode" aria-label="Stream and record" /></label>
                </div>
                <p class="broadcast-choice-hint">This choice applies to this stream. New streams start with recording off.</p>
              </fieldset>
              <div v-else class="broadcast-record-summary" :class="{ 'is-recording': recordingInProgress }" role="status">
                <CircleDot v-if="recordingInProgress" :size="21" aria-hidden="true" /><CircleOff v-else :size="21" aria-hidden="true" />
                <div><h3 ref="stepHeading" tabindex="-1">{{ recordingFinishing ? 'Recording is finishing' : recordingRunning ? broadcast.active ? 'Recording on this station' : 'A recording is already running' : 'No local recording' }}</h3><p>{{ recordingInProgress ? recordingDescription : 'No video or audio files are being saved on this station.' }}</p><span v-if="recordingRunning && production?.recording?.name" class="broadcast-recording-name">{{ production.recording.name }}</span></div>
              </div>
            </section>
          <div class="broadcast-workspace">
            <section class="broadcast-picture-column" aria-label="Program and recording">
              <div class="broadcast-section-heading"><h3><span class="broadcast-program-dot" />Program</h3><span><VolumeX :size="12" />Muted preview</span></div>
              <div class="broadcast-program-monitor" role="region" aria-label="Program preview">
                <template v-if="broadcast.open && production?.engineState === 'running'">
                  <LoadingSkeleton v-if="!previewReady" class="broadcast-monitor-placeholder" label="Connecting to Program…"><Skeleton height="100%" :radius="0" /></LoadingSkeleton>
                  <StudioMonitor :output-id="PROGRAM_MONITOR_OUTPUT_ID" :audible="false" @ready="previewReady = $event" />
                </template>
                <div v-else class="broadcast-monitor-empty"><EmptyStateIcon v-if="!production?.programName" subject="output" /><Aperture v-else :size="30" :stroke-width="1.2" /><strong>{{ production?.programName || 'No scene on Program' }}</strong><span>{{ production?.programName ? 'The engine starts when you go live.' : 'Send a presentation to Program, or choose a scene in Studio first.' }}</span></div>
              </div>
              <dl class="broadcast-program"><div><dt><Film :size="14" />Picture</dt><dd>{{ production?.programName || 'No Program selected' }}</dd></div><div><dt><Volume2 :size="14" />Main audio</dt><dd>{{ production?.mainAudioName || 'Existing Program mix' }}<em v-if="production?.masterMuted">Muted</em></dd></div></dl>
              <section class="broadcast-quality" aria-label="Stream setup">
                <label class="broadcast-field"><span>Stream quality</span><select v-model="form.profile" aria-label="Stream quality" :disabled="settingsDisabled"><option value="720p">720p · 30 fps</option><option value="1080p">1080p · 30 fps</option></select></label>
              </section>
              <section v-if="!broadcast.active || attentionChecks.length" class="broadcast-preflight" aria-label="Stream readiness">
                <div class="broadcast-readiness-summary" :class="{ ready: preflight?.ready && !dirty && !attentionChecks.length, attention: !preflight?.ready || dirty || attentionChecks.length }"><CircleCheck v-if="preflight?.ready && !dirty && !attentionChecks.length" :size="16" /><CircleAlert v-else :size="16" /><strong>{{ readinessLabel }}</strong><button type="button" class="broadcast-icon" :disabled="!!broadcast.busy" aria-label="Refresh stream checks" @click="broadcast.check()"><SkeletonIndicator v-if="broadcast.busy === 'check'" /><RefreshCw v-else :size="13" /></button></div>
                <p v-if="dirty && attentionChecks.length" class="broadcast-caption">Checks below reflect your saved setup.</p>
                <ul v-if="attentionChecks.length" class="broadcast-attention-checks"><li v-for="check in attentionChecks" :key="check.id" :class="`check-${checkState(check)}`"><CircleAlert :size="13" /><span>{{ check.message }}</span></li></ul>
                <button type="button" class="broadcast-readiness-toggle" :aria-expanded="readinessExpanded" :aria-label="readinessExpanded ? 'Hide readiness details' : 'Show readiness details'" @click="readinessExpanded = !readinessExpanded"><span>{{ passedCount }} {{ passedCount === 1 ? 'check' : 'checks' }} passed<span v-if="preflight?.estimatedUploadKbps"> · ~{{ (preflight.estimatedUploadKbps / 1000).toFixed(1) }} Mb/s upload</span></span><ChevronDown :size="13" :class="{ expanded: readinessExpanded }" /></button>
                <div v-if="readinessExpanded" class="broadcast-readiness-details"><ul><li v-for="check in detailChecks" :key="check.id"><CircleCheck v-if="check.ok" :size="13" /><CircleAlert v-else :size="13" /><span>{{ check.message }}</span></li></ul><p class="broadcast-caption">Upload is an estimate, not a connection speed test.</p></div>
              </section>
            </section>
            <section class="broadcast-destination-column" aria-label="Stream destinations">
              <div class="broadcast-section-heading"><h3>Destinations</h3><span>{{ broadcast.active ? `${enabledCount} enabled` : 'Choose where to stream' }}</span></div>
              <p v-if="broadcast.active || !identity.me?.isAdmin" class="broadcast-settings-note"><ShieldCheck :size="14" /><span>{{ broadcast.active ? 'Setup is locked while your stream is active.' : 'An administrator manages destination setup. You can start and end the stream.' }}</span></p>
              <div class="broadcast-destinations">
                <article v-for="destination in destinations" :key="destination.id" class="broadcast-destination" :data-destination="destination.id" :data-state="destination.state">
                  <div class="broadcast-destination-row">
                    <span class="broadcast-destination-icon" :class="`brand-${destination.id}`"><component :is="destination.icon" :size="21" :stroke-width="1.65" /></span>
                    <div class="broadcast-destination-identity"><strong>{{ destination.name }}<small v-if="destination.pending">Unsaved</small></strong><span class="broadcast-sink-state" :class="`sink-${destination.tone}`"><i />{{ destination.label }}<small v-if="broadcast.active && destination.retries"> · attempt {{ destination.retries }}</small></span></div>
                    <label class="broadcast-destination-switch"><input type="checkbox" :checked="draftEnabled(destination.id)" :aria-label="`Enable ${destination.name} destination`" :disabled="settingsDisabled" @change="changeEnabled(destination.id, $event)" /><span aria-hidden="true" /></label>
                  </div>
                  <p v-if="destination.error && (broadcast.active || destination.state === 'error')" class="broadcast-destination-error">{{ destination.error }}</p>
                  <div class="broadcast-destination-toolbar">
                    <button type="button" class="broadcast-text-button" :aria-label="`Configure ${destination.name} destination`" :aria-expanded="expandedDestination === destination.id" @click="expandedDestination = expandedDestination === destination.id ? null : destination.id"><Settings2 :size="12" />{{ destination.id === 'watch' ? 'Watch setup' : destination.hasKey ? 'Manage key' : 'Configure' }}<ChevronDown :size="12" :class="{ expanded: expandedDestination === destination.id }" /></button>
                    <div v-if="broadcast.active && destination.enabled" class="broadcast-destination-actions"><button v-if="['error', 'stopped'].includes(destination.state) && destination.configured" type="button" :aria-label="`Retry ${destination.name} destination`" :disabled="!!broadcast.busy" @click="broadcast.retry(destination.id)"><RefreshCw :size="12" />Retry</button><button v-if="['live', 'connecting', 'retrying'].includes(destination.state)" type="button" :aria-label="`Stop ${destination.name} destination`" :disabled="!!broadcast.busy" @click="broadcast.stopDestination(destination.id)"><Square :size="10" />Stop</button></div>
                    <span v-else-if="destination.configured" class="broadcast-destination-saved"><Check :size="11" />{{ destination.id === 'watch' ? 'Relay configured' : 'Key saved' }}</span>
                  </div>
                  <fieldset v-if="expandedDestination === destination.id" class="broadcast-destination-setup" :disabled="settingsDisabled">
                    <template v-if="destination.id !== 'watch'">
                      <label v-if="destination.id === 'instagram'" class="broadcast-field"><span>Stream URL</span><input v-model="form.instagram.streamUrl" type="url" aria-label="Instagram stream URL" autocomplete="off" spellcheck="false" placeholder="Paste the Stream URL from Instagram" maxlength="2048" /></label>
                      <label class="broadcast-field"><span>Stream key<span>{{ destination.hasKey ? 'Saved on station' : 'Not configured' }}</span></span><input v-model="form[destination.id].streamKey" type="password" :aria-label="`${destination.name} stream key`" autocomplete="new-password" spellcheck="false" :placeholder="destination.hasKey ? 'Leave blank to keep the saved key' : 'Paste your stream key'" maxlength="2048" :disabled="settingsDisabled || form[destination.id].clearKey" /></label>
                      <p class="broadcast-caption">Secure RTMPS connection. Keys are never sent back to this browser.</p>
                      <p v-if="destination.id === 'instagram'" class="broadcast-caption">Copy both values from Instagram Live Producer. Replace a single-use key before each broadcast, or use a persistent key if your account offers one.</p>
                      <label v-if="destination.hasKey" class="broadcast-checkbox"><input v-model="form[destination.id].clearKey" type="checkbox" :aria-label="`Remove saved ${destination.name} stream key`" />Remove saved key</label>
                    </template>
                    <template v-else><p class="broadcast-caption">{{ localWatch ? 'Local Watch is available while this launcher is running.' : config.watch.configured ? 'Watch relay is configured on this station.' : 'Public Watch is not configured on this station.' }}</p><p v-if="!localWatch" class="broadcast-caption">An administrator sets the public domain, relay and access credentials on the server.</p></template>
                  </fieldset>
                  <div v-if="destination.id === 'watch' && watchUrl && (draftEnabled('watch') || broadcast.active)" class="broadcast-watch"><span :title="watchUrl">{{ watchUrl.replace(/^https?:\/\//, '') }}</span><div class="broadcast-watch-actions"><button type="button" aria-label="Copy Lumen Watch link" @click="copyWatchLink"><Copy :size="12" />Copy link</button><a :href="watchUrl" target="_blank" rel="noopener noreferrer" aria-label="Open Lumen Watch"><ArrowUpRight :size="13" />Open</a></div><p v-if="copyMessage" role="status">{{ copyMessage }}</p></div>
                </article>
              </div>
              <p v-if="draftEnabled('instagram')" class="broadcast-caption">Keep Instagram Live Producer open and click Go Live there once the preview appears. End the live video there before stopping its feed in Lumen.</p>
              <p class="broadcast-caption broadcast-destination-caption">{{ broadcast.active ? 'Sending confirms the connection. Publish in each platform’s live dashboard when its preview is ready.' : 'Your Studio picture and audio go to every enabled destination. Nothing starts until you confirm.' }}</p>
            </section>
          </div>
          </template>
          <section v-else-if="phase === 'start'" class="broadcast-confirmation broadcast-start-review" aria-label="Confirm stream start">
            <div class="broadcast-review-hero">
              <img src="/images/lumen-go-live-signal.jpg" alt="" aria-hidden="true" />
              <button type="button" class="broadcast-text-button" :disabled="!!broadcast.busy" @click="phase = 'main'"><ArrowLeft :size="13" />Back to setup</button>
              <div><h2 ref="stepHeading" tabindex="-1">Ready to go live?</h2><p>{{ recordingRunning ? 'Send your Program and keep your current recording.' : willStartRecording ? 'Send your Program and keep a local recording.' : 'Send your Program without starting a local recording.' }}</p></div>
            </div>
            <div class="broadcast-review-content">
              <dl class="broadcast-review-facts"><div><dt>Send to</dt><dd>{{ enabledNames || 'No destination selected' }}</dd></div><div><dt>Picture &amp; audio</dt><dd>{{ production?.programName || 'No Program selected' }}<small>{{ production?.mainAudioName || 'Main audio' }}</small></dd></div><div><dt>Quality</dt><dd>{{ config.profile }} · 30 fps</dd></div></dl>
              <div class="broadcast-record-summary" :class="{ 'is-recording': recordingEmphasis }" role="status">
                <CircleDot v-if="recordingEmphasis" :size="21" aria-hidden="true" /><CircleOff v-else :size="21" aria-hidden="true" />
                <div><h3>{{ recordingSummary }}</h3><p>{{ recordingDescription }}</p></div>
                <button v-if="!recordingInProgress" type="button" class="broadcast-text-button" :disabled="!!broadcast.busy" @click="phase = 'main'">Change</button>
              </div>
              <label v-if="willStartRecording" class="broadcast-field broadcast-recording-title"><span>Recording name <small>Optional</small></span><input v-model="title" type="text" maxlength="100" aria-label="Service recording name" :disabled="!!broadcast.busy" placeholder="e.g. Sunday service" /></label>
              <ul v-if="attentionChecks.length" class="broadcast-confirm-checks"><li v-for="check in attentionChecks" :key="check.id" :class="`check-${checkState(check)}`"><CircleAlert :size="14" /><span>{{ check.message }}</span></li></ul>
              <p v-else class="broadcast-confirm-ready"><CircleCheck :size="15" />Ready to start · {{ passedCount }} {{ passedCount === 1 ? 'check' : 'checks' }} passed</p>
              <p v-if="configFor('instagram')?.enabled" class="broadcast-caption">Keep Instagram Live Producer open. Once its preview appears, click Go Live on Instagram. Instagram receives the same landscape Program as your other destinations.</p>
              <p class="broadcast-caption">Confirm publication in each platform’s live dashboard once its preview is ready.</p>
            </div>
          </section>
          <section v-else class="broadcast-confirmation" aria-label="Confirm stream end">
            <button type="button" class="broadcast-text-button" :disabled="!!broadcast.busy" @click="phase = 'main'"><ArrowLeft :size="13" />Back to stream</button>
            <h2 ref="stepHeading" tabindex="-1">End this stream?</h2><p>Stop sending Program to all destinations. Your Studio picture and audio stay as they are.</p>
            <div v-if="recordingRunning" class="broadcast-mode-grid">
              <label class="broadcast-mode-choice" :class="{ selected: !stopRecording }"><CircleDot :size="21" aria-hidden="true" /><span><strong>Keep recording</strong><small>End the stream. Recording continues.</small></span><input v-model="stopRecording" type="radio" :value="false" name="broadcast-stop-recording" aria-label="Keep recording when ending stream" :disabled="!!broadcast.busy" /></label>
              <label class="broadcast-mode-choice" :class="{ selected: stopRecording }"><Square :size="21" aria-hidden="true" /><span><strong>Stop both</strong><small>End the stream and finish the recording.</small></span><input v-model="stopRecording" type="radio" :value="true" name="broadcast-stop-recording" aria-label="Stop recording when ending stream" :disabled="!!broadcast.busy" /></label>
            </div>
            <div v-else class="broadcast-record-summary" role="status"><CircleOff :size="21" aria-hidden="true" /><div><h3>{{ recordingFinishing ? 'Recording is finishing' : 'No local recording' }}</h3><p>{{ recordingFinishing ? 'Your files will finish saving.' : 'There is no recording to stop.' }}</p></div></div>
            <p v-if="configFor('instagram')?.enabled" class="broadcast-caption">End the live video in Instagram first, then end the stream here.</p>
          </section>
        </template>
        <p v-if="broadcast.snapshot?.session?.error" class="broadcast-error" role="alert"><CircleAlert :size="14" /><span>{{ broadcast.snapshot.session.error }}</span></p>
        <p v-if="broadcast.offlineBlocked" class="broadcast-error" role="status">Offline · Online destinations need internet. Turn them off to use local Watch. Local recording remains available.</p>
        <p v-if="broadcast.error" class="broadcast-error" role="alert"><CircleAlert :size="14" /><span>{{ broadcast.error }}</span><button v-if="!config" type="button" class="broadcast-text-button" @click="broadcast.refresh()">Retry</button></p>
      </div>
      <footer v-if="config" class="broadcast-panel-footer">
        <div class="broadcast-footer-status" role="status">
          <span class="broadcast-footer-message" :class="{ 'is-recording': recordingEmphasis }"><CircleDot v-if="recordingEmphasis" :size="15" aria-hidden="true" /><CircleOff v-else :size="15" aria-hidden="true" />{{ phase === 'stop' && recordingRunning ? stopRecording ? 'Recording will stop' : 'Recording will continue' : recordingLabel }}</span>
          <span v-if="phase === 'main' && dirty" class="broadcast-footer-message is-unsaved">Save setup before going live.</span>
          <span v-else-if="saved && phase === 'main'" class="broadcast-footer-message is-saved"><Check :size="12" />Setup saved</span>
        </div>
        <div class="broadcast-footer-actions">
          <template v-if="phase === 'start'"><button type="button" class="broadcast-secondary" :disabled="!!broadcast.busy" @click="phase = 'main'">Back</button><button type="button" class="broadcast-primary" :disabled="!!broadcast.busy || !preflight?.ready || dirty || broadcast.offlineBlocked" @click="start"><SkeletonIndicator v-if="broadcast.busy" /><CircleDot v-else-if="recordingEmphasis" :size="14" /><Radio v-else :size="14" />{{ broadcast.busy === 'start' ? 'Starting stream…' : startLabel }}</button></template>
          <template v-else-if="phase === 'stop'"><button type="button" class="broadcast-secondary" :disabled="!!broadcast.busy" @click="phase = 'main'">Cancel</button><button type="button" class="broadcast-danger" :disabled="!!broadcast.busy" @click="stop"><SkeletonIndicator v-if="broadcast.busy" /><Square v-else :size="12" />{{ broadcast.busy === 'stop' ? 'Ending stream…' : stopLabel }}</button></template>
          <template v-else>
            <button v-if="dirty" type="button" class="broadcast-secondary" :disabled="settingsDisabled || !dirty" @click="saveSettings"><SkeletonIndicator v-if="broadcast.busy === 'save'" />Save setup</button>
            <button v-if="broadcast.active" type="button" class="broadcast-danger" :disabled="!!broadcast.busy" @click="prepareStop"><Square :size="12" />End stream</button>
            <button v-else type="button" class="broadcast-primary" :disabled="!!broadcast.busy || dirty" @click="prepareStart"><SkeletonIndicator v-if="broadcast.busy && broadcast.busy !== 'save'" /><ArrowUpRight v-else :size="14" />Review stream</button>
          </template>
        </div>
      </footer>
    </DialogContent>
  </Dialog>
</template>
