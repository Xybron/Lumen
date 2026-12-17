<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, shallowRef, useId } from 'vue';
import { Monitor, Plus, ArrowLeft, ArrowUpRight, Eye, EyeOff, RotateCcw, Trash2, Link2, Copy, Check, ShieldCheck, RefreshCw, MoreHorizontal, ChevronRight, SlidersHorizontal, AppWindow, Radio } from 'lucide-vue-next';
import StudioPropertyInput from './StudioPropertyInput.vue';
import SceneThumbnail from './SceneThumbnail.vue';
import PinnedEditsSetting from './PinnedEditsSetting.vue';
import { Notice } from '@/components/ui/notice';
import { studioApi, studioRequest } from '@/lib/studio/api';
import { useStudioStore } from '@/stores/studio';
import { useOutputsStore } from '@/stores/outputs';
import { useIdentityStore } from '@/stores/identity';
import { listDisplays, openDisplayOutput, desktopDisplays, assignedDisplay, type DisplayPreference, type ConnectedDisplay } from '@/lib/studio/display-outputs';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { useConfirmation } from '@/composables/useConfirmation';
import { pinnedEdits, pinnedEditsLabel } from '@/lib/studio/pinned-edits';
import type { StudioOutput, StudioScene } from '../../../../shared/production';

const props = defineProps<{ outputs: StudioOutput[]; scenes: StudioScene[]; pending: boolean; canOperate: boolean; programName?: string }>();
const emit = defineEmits<{ add: []; rename: [id: string, name: string]; route: [id: string, sceneId: string | null]; blank: [id: string, blanked: boolean]; audio: [id: string]; hold: [id: string, held: boolean]; refresh: [id: string]; remove: [id: string] }>();
interface DeliveryLink { outputId: string; url: string | null; localUrl: string | null; networkUrl: string | null; viewers: number }
interface DeliveryStatus { running: boolean; host: string; port: number; interfaces: { address: string; label: string }[]; links: DeliveryLink[]; maxViewers: number; perLinkLimit: number }
interface ExternalStatus { configured: boolean; verified: boolean; url: string | null; message: string; status?: string }
const nativeDisplays = desktopDisplays();
const studio = useStudioStore(), outputsUi = useOutputsStore(), identity = useIdentityStore();
const operator = identity.me?.id;
const canAct = () => !disposed && !!operator && identity.me?.id === operator && props.canOperate && identity.can('*', 'author');
const root = ref<HTMLElement | null>(null);
const { confirmAction } = useConfirmation();
const open = ref(false), outputId = ref('program'), tab = ref<'display' | 'computer' | 'network' | 'external'>('computer');
const delivery = ref<DeliveryStatus | null>(null), external = ref<ExternalStatus | null>(null), error = ref(''), notice = ref(''), busy = ref(false), copied = ref(false);
const linkSound = ref(false), shareArea = ref<'computer' | 'network' | 'external'>('computer');
const setupId = useId();
const manualWindows = ref(new Set<string>((() => {
  try { const saved = JSON.parse(localStorage.getItem('lumen.output.windows') || '[]'); return Array.isArray(saved) ? saved.filter(id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(id)) : []; }
  catch { return []; }
})()));
const sharing = computed(() => open.value && tab.value !== 'display');
// Native display handles are keyed by the original choice object; never proxy it.
const displays = shallowRef<ConnectedDisplay[]>([]), displaysRead = ref(false), displayMessage = ref('Find connected monitors and projectors, or open a window and move it yourself.');
let stopDisplays: (() => void) | undefined, copyTimer: ReturnType<typeof setTimeout> | undefined, disposed = false;
const preferences = ref<Record<string, DisplayPreference>>((() => {
  try {
    const value = JSON.parse(localStorage.getItem('lumen.output.displays') || '{}');
    return Object.fromEntries(Object.entries(value).filter(([id, item]) => /^[a-zA-Z0-9_-]{1,80}$/.test(id) && !!item && typeof item === 'object'
      && typeof (item as DisplayPreference).label === 'string' && (item as DisplayPreference).label.length <= 120
      && Number.isFinite((item as DisplayPreference).width) && Number.isFinite((item as DisplayPreference).height))) as Record<string, DisplayPreference>;
  } catch { return {}; }
})());
const output = computed(() => props.outputs.find(item => item.id === outputId.value));
const name = computed(() => outputId.value === 'program' ? 'Program' : output.value?.name || 'Output');
const link = computed(() => delivery.value?.links.find(item => item.outputId === outputId.value));
const shareUrl = computed(() => {
  const value = tab.value === 'external' ? external.value?.url : tab.value === 'network' ? link.value?.networkUrl : link.value?.localUrl || link.value?.url;
  if (!value || !linkSound.value) return value;
  const url = new URL(value), fragment = new URLSearchParams(url.hash.slice(1)); fragment.set('audio', '1'); url.hash = fragment.toString(); return url.href;
});
const chosenDisplay = computed(() => {
  const saved = preferences.value[outputId.value];
  return assignedDisplay(displays.value, saved);
});
const hasPicture = computed(() => outputId.value === 'program' || output.value?.mode === 'program' ? !!studio.state?.program : !!output.value?.scene);
const displayMissing = computed(() => !!preferences.value[outputId.value] && displaysRead.value && !chosenDisplay.value);
const canOpenDisplay = computed(() => hasPicture.value && !props.pending && (!!chosenDisplay.value || manualWindows.value.has(outputId.value)));
const sceneSources = computed(() => studio.state?.sources ?? []);
const programScene = computed(() => studio.state?.program ?? null);
/** What a screen shows right now: Program, or its pinned copy of a scene. */
function shownScene(item: StudioOutput) { return item.mode === 'program' ? programScene.value : item.scene; }
const routeSceneId = computed(() => !output.value || output.value.mode === 'program' ? '' : output.value.scene?.id ?? '');
// A pinned screen keeps its copy even after the scene itself is deleted.
const savedCopy = computed(() => output.value?.mode === 'scene' && output.value.scene && !props.scenes.some(scene => scene.id === output.value?.scene?.id) ? output.value.scene : null);
function chooseRoute(sceneId: string) {
  if (!output.value || !props.canOperate || props.pending || sceneId === routeSceneId.value) return;
  emit('route', outputId.value, sceneId || null);
}
function displayCaption(id: string) { return preferences.value[id]?.label || (manualWindows.value.has(id) ? 'Movable window' : 'No screen chosen'); }
const rowEdits = computed(() => new Map(props.outputs.map(item => [item.id, pinnedEdits(item, props.scenes, props.pending)])));
function routeCaption(item: StudioOutput) { return item.mode === 'program' ? `Program · ${props.programName || 'Waiting for content'}` : `Scene · ${item.scene?.name || 'Choose a scene'}`; }
function outputStatus(item: StudioOutput) {
  if (item.blanked) return 'Picture hidden';
  if (!preferences.value[item.id]) return manualWindows.value.has(item.id) ? 'Window mode' : 'Needs setup';
  if (displaysRead.value && !assignedDisplay(displays.value, preferences.value[item.id])) return 'Display disconnected';
  return 'Screen selected';
}
function showScreen(item: StudioOutput) {
  if (!preferences.value[item.id] && !manualWindows.value.has(item.id)) void setup(item.id, 'display');
  else void openDisplay(item.id);
}
async function action(work: () => Promise<void>) {
  if (busy.value || !canAct()) return;
  busy.value = true; error.value = ''; notice.value = ''; copied.value = false;
  try { await work(); } catch (cause) { if (canAct()) error.value = cause instanceof Error ? cause.message : 'Output setup could not be completed.'; }
  finally { busy.value = false; }
}
async function setup(id: string, area: typeof tab.value) {
  if (busy.value || !canAct() || id !== 'program' && !props.outputs.some(item => item.id === id)) return;
  outputId.value = id; tab.value = area; shareArea.value = area === 'display' ? 'computer' : area; open.value = true; error.value = ''; notice.value = ''; copied.value = false; linkSound.value = false;
  await action(async () => {
    if (area === 'display') { if (nativeDisplays) await findDisplays(); }
    else {
      const [nextDelivery, nextExternal] = await Promise.all([studioRequest<DeliveryStatus>('/output-delivery'), studioRequest<ExternalStatus>('/output-delivery/external')]);
      if (!canAct()) return;
      delivery.value = nextDelivery; external.value = nextExternal;
    }
  });
  await nextTick();
  if (open.value && canAct()) root.value?.querySelector<HTMLElement>('.output-step-heading')?.focus();
}
async function selectTab(area: typeof tab.value) {
  if (busy.value || !canAct()) return;
  tab.value = area; if (area !== 'display') shareArea.value = area;
  error.value = ''; notice.value = ''; copied.value = false;
  if (area === 'display' && nativeDisplays && !displaysRead.value) await action(findDisplays);
}
function destinationKey(event: KeyboardEvent) {
  if (busy.value || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
  event.preventDefault();
  const screen = event.key === 'Home' || (event.key !== 'End' && sharing.value);
  void (screen ? Promise.resolve(reset()) : setup('program', 'computer')).then(() => nextTick(() => {
    if (canAct()) document.getElementById(setupId + (screen ? '-screen' : '-share'))?.focus();
  }));
}
async function findDisplays() {
  if (!canAct()) return;
  error.value = ''; const result = await listDisplays();
  if (!canAct()) return;
  stopDisplays?.(); displays.value = result.displays; displaysRead.value = true; displayMessage.value = result.message;
  stopDisplays = result.subscribe(items => { displays.value = items; });
}
function chooseDisplay(id: string) {
  if (!canAct()) return;
  const selected = displays.value.find(item => item.id === id);
  const next = { ...preferences.value };
  if (selected) next[outputId.value] = { ...(nativeDisplays ? { id: selected.id } : {}), label: selected.label, width: selected.width, height: selected.height }; else delete next[outputId.value];
  preferences.value = next;
  if (selected) manualWindows.value.delete(outputId.value); else manualWindows.value.add(outputId.value);
  try {
    localStorage.setItem('lumen.output.displays', JSON.stringify(next));
    localStorage.setItem('lumen.output.windows', JSON.stringify([...manualWindows.value]));
  } catch { /* Optional device-local preference. */ }
  outputsUi.changed();
}
async function startEngine() {
  if (!canAct()) return;
  if (studio.status.state !== 'running') {
    const next = await studioApi.start();
    if (canAct()) studio.status = next;
  }
}
async function openDisplay(id = outputId.value) {
  if (!canAct() || busy.value || props.pending) return;
  const destination = props.outputs.find(item => item.id === id);
  if (id !== 'program' && !destination) { error.value = 'This output has been removed.'; return; }
  if ((id === 'program' || destination?.mode === 'program') ? !studio.state?.program : !destination?.scene) {
    error.value = 'Choose content in Studio or send it to Program, then show this screen.'; return;
  }
  const saved = preferences.value[id];
  if (nativeDisplays) {
    await action(async () => {
      const current = await nativeDisplays.list();
      if (!canAct()) return;
      displays.value = current; displaysRead.value = true;
      const selected = assignedDisplay(current, saved);
      if (saved && !selected) throw new Error('That display is disconnected or ambiguous. Find displays again or choose Manual window.');
      await startEngine();
      if (!canAct()) return;
      const result = await nativeDisplays.open({ outputId: id, displayId: selected?.id ?? null });
      if (result.status !== 'opened') throw new Error(result.message);
      notice.value = result.message;
    });
    return;
  }
  const selected = assignedDisplay(displays.value, saved);
  if (saved && displaysRead.value && !selected) { error.value = 'That display is disconnected. Find displays again or choose Manual window.'; return; }
  const result = openDisplayOutput(`/studio/output/${encodeURIComponent(id)}?display=1`, selected ?? null, { windowName: `lumen-output-${id}` });
  if (result.status === 'opened') {
    // Open synchronously while the click still carries browser user activation.
    // The output waits for the renderer to become ready in its own window.
    await action(async () => { await startEngine(); notice.value = result.message; });
  } else { error.value = result.message; notice.value = ''; }
}
async function createLink() { await action(async () => { delivery.value = await studioRequest('/output-delivery/links', { method: 'POST', body: JSON.stringify({ outputId: outputId.value }) }); outputsUi.changed(); }); }
async function network(host: string) {
  if (host !== '127.0.0.1' && !await confirmAction({ title: 'Allow output viewers on this network?', description: 'Only the separate, view-only output listener will be available. Anyone with a link can see its picture and enabled audio. Studio controls and saved keys stay private.', confirmLabel: 'Enable network output', details: [host], note: 'Use a trusted church network. Do not forward this port or expose it through a public tunnel.' })) return;
  await action(async () => { delivery.value = await studioRequest('/output-delivery/network', { method: 'POST', body: JSON.stringify({ host }) }); });
}
async function revoke() {
  if (!await confirmAction({ title: 'Revoke this output link?', description: 'Current link viewers will disconnect. Creating a new link will give it a different key; your output routing and Main audio will not change.', confirmLabel: 'Revoke link', tone: 'danger' })) return;
  await action(async () => { delivery.value = await studioRequest(`/output-delivery/links/${encodeURIComponent(outputId.value)}`, { method: 'DELETE' }); outputsUi.changed(); });
}
async function verifyExternal() { await action(async () => { external.value = await studioRequest('/output-delivery/external/verify', { method: 'POST', body: '{}' }); }); }
async function copyLink() {
  if (!canAct()) return;
  const value = shareUrl.value; if (!value) return;
  try { await navigator.clipboard.writeText(value); copied.value = true; clearTimeout(copyTimer); copyTimer = setTimeout(() => { copied.value = false; }, 2000); }
  catch { error.value = 'Clipboard access is unavailable. Select and copy the link below.'; }
}
function reset() { open.value = false; error.value = ''; notice.value = ''; copied.value = false; }
async function backToScreens() {
  const id = outputId.value; reset(); await nextTick();
  root.value?.querySelector<HTMLElement>(`[data-output-id="${CSS.escape(id)}"] button`)?.focus();
}
async function focusOutput(id: string) {
  reset(); await nextTick();
  const card = root.value?.querySelector<HTMLElement>(`[data-output-id="${CSS.escape(id)}"]`);
  card?.scrollIntoView({ block: 'nearest' }); card?.querySelector<HTMLElement>('input, button')?.focus({ preventScroll: true });
}
onBeforeUnmount(() => { disposed = true; stopDisplays?.(); clearTimeout(copyTimer); });
defineExpose({ setup, reset, focusOutput });
</script>

<template>
  <div ref="root" class="shared-output-content">
    <div class="output-tabs-bar"><div class="output-destination-tabs" role="tablist" aria-label="Output destination" @keydown="destinationKey">
      <button :id="setupId + '-screen'" role="tab" :aria-selected="!sharing" :aria-controls="setupId + '-panel'" :tabindex="!sharing ? 0 : -1" :disabled="busy" @click="reset"><Monitor :size="16" />Screens</button>
      <button :id="setupId + '-share'" role="tab" :aria-selected="sharing" :aria-controls="setupId + '-panel'" :tabindex="sharing ? 0 : -1" :disabled="busy" @click="setup('program', 'computer')"><Link2 :size="16" />Share a link</button>
    </div></div>
    <div :id="setupId + '-panel'" role="tabpanel" :aria-labelledby="setupId + (sharing ? '-share' : '-screen')" class="output-workspace dialog-body">
      <section v-if="!open" class="outputs-panel" aria-label="Output configuration">
        <div class="program-output-card" data-output-id="program">
          <span class="output-thumb program-output-thumb"><SceneThumbnail v-if="programScene" :scene="programScene" :sources="sceneSources" /><Radio v-else :size="18" /><span class="output-thumb-badge live">Program</span></span><div><span class="output-section-label">CURRENT PROGRAM</span><h3>{{ programName || 'No content on Program yet' }}</h3><p>Every screen that follows Program shows this.</p></div>
          <DropdownMenu><DropdownMenuTrigger as-child><button class="s-icon" aria-label="More Program output options"><MoreHorizontal :size="18" /></button></DropdownMenuTrigger><DropdownMenuContent align="end"><DropdownMenuItem :disabled="!canOperate || busy" @select="setup('program', 'display')"><AppWindow :size="14" />Set up Program screen</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
        </div>
        <div class="outputs-heading"><div><h2>Your screens <small class="panel-count">{{ outputs.length }}</small></h2><p>Each screen can follow Program or show its own scene.</p></div><button class="s-button" aria-label="Add screen" :disabled="!canOperate || pending || busy || outputs.length >= 6" @click="emit('add')"><Plus :size="15" />Add screen</button></div>
        <div class="output-list">
          <article v-for="item in outputs" :key="item.id" class="output-row" :data-output-id="item.id" :aria-label="item.name + ' output'">
            <span class="output-thumb output-row-thumb" :class="{ dimmed: item.blanked }"><SceneThumbnail v-if="shownScene(item)" :scene="shownScene(item)!" :sources="sceneSources" /><Monitor v-else :size="20" /><span v-if="item.blanked" class="output-thumb-hidden"><EyeOff :size="15" />Hidden</span></span>
            <div class="output-row-identity"><h3>{{ item.name }}</h3><p class="output-display-caption">{{ displayCaption(item.id) }}</p><p class="output-route-caption">{{ routeCaption(item) }}</p><p v-if="rowEdits.get(item.id)" class="output-edits-caption" :class="{ 'is-current': rowEdits.get(item.id)!.follows && !rowEdits.get(item.id)!.behind, 'is-waiting': rowEdits.get(item.id)!.behind }"><span aria-hidden="true" />{{ pinnedEditsLabel(rowEdits.get(item.id)!) }}</p></div>
            <div class="output-row-actions">
              <button v-if="rowEdits.get(item.id)?.behind && !rowEdits.get(item.id)!.follows" class="s-button" :disabled="!canOperate || busy || pending" :aria-label="'Update ' + item.name + ' with your edits'" @click="emit('refresh', item.id)"><RotateCcw :size="15" />Update</button>
              <button class="s-button" :class="{ primary: preferences[item.id] || manualWindows.has(item.id) }" :disabled="!canOperate || busy || pending" :aria-label="(preferences[item.id] || manualWindows.has(item.id) ? 'Show ' : 'Set up ') + item.name + ' on screen'" @click="showScreen(item)"><ArrowUpRight v-if="preferences[item.id] || manualWindows.has(item.id)" :size="15" /><Monitor v-else :size="15" />{{ preferences[item.id] || manualWindows.has(item.id) ? 'Show on screen' : 'Choose screen' }}</button>
              <button class="s-icon output-settings-button" :disabled="!canOperate || busy" :aria-label="'Set up ' + item.name + ' display'" title="Screen settings" @click="setup(item.id, 'display')"><SlidersHorizontal :size="17" /></button>
              <DropdownMenu><DropdownMenuTrigger as-child><button class="s-icon" :disabled="!canOperate || busy || pending" :aria-label="'More options for ' + item.name"><MoreHorizontal :size="18" /></button></DropdownMenuTrigger><DropdownMenuContent align="end">
                <DropdownMenuItem @select="setup(item.id, 'computer')"><Link2 :size="14" />Share {{ item.name }} link</DropdownMenuItem>
                <DropdownMenuItem v-if="outputs.length > 1" variant="destructive" :aria-label="'Remove ' + item.name" @select="emit('remove', item.id)"><Trash2 :size="14" />Remove screen</DropdownMenuItem>
              </DropdownMenuContent></DropdownMenu>
            </div>
            <div class="output-row-footer"><span class="output-status" :class="{ attention: item.blanked || outputStatus(item) === 'Display disconnected' }"><span aria-hidden="true"></span>{{ outputStatus(item) }}</span><button class="output-visibility" :aria-pressed="item.blanked" :aria-label="(item.blanked ? 'Show ' : 'Blank ') + item.name + ' picture'" :disabled="!canOperate || pending" @click="emit('blank', item.id, !item.blanked)"><Eye v-if="item.blanked" :size="13" /><EyeOff v-else :size="13" />{{ item.blanked ? 'Restore picture' : 'Hide picture' }}</button></div>
          </article>
        </div>
        <Notice v-if="outputs.length >= 6" tone="info" class="output-overview-notice" message="All six screen slots are in use. Set up or remove an existing screen to change one." />
        <p class="output-overview-help"><Monitor :size="13" />{{ nativeDisplays ? 'Connected screens open fullscreen automatically.' : 'Choose a connected screen, or use a movable window.' }}</p>
      </section>
      <section v-else-if="tab === 'display'" class="output-setup-dialog" aria-label="Screen setup">
        <div class="output-setup-navigation"><button class="output-back" :disabled="busy" @click="backToScreens"><ArrowLeft :size="14" />All screens</button><ChevronRight :size="13" aria-hidden="true" /><h3 class="output-step-heading" tabindex="-1">{{ name }} output</h3></div>
        <div class="output-setup-body">
          <section class="output-setup-card">
            <div class="output-setup-title"><span class="output-step-number">1</span><div><h3>Where should it appear?</h3><p>Choose a connected screen.</p></div><button class="s-button output-refresh" :disabled="busy" @click="action(findDisplays)"><RefreshCw :size="13" :class="{ spinning: busy }" />{{ displaysRead ? 'Refresh displays' : 'Find displays' }}</button></div>
            <p v-if="busy && !displaysRead" class="output-setup-hint" role="status">Finding connected screens…</p>
            <Notice v-if="displayMissing" tone="warning" :message="`${preferences[outputId]?.label} is disconnected. Reconnect it or choose another screen.`" />
            <fieldset class="output-display-grid"><legend class="sr-only">Connected display</legend>
              <label v-for="display in displays" :key="display.id" class="output-display-tile" :class="{ selected: chosenDisplay?.id === display.id }"><input type="radio" :name="setupId + '-display'" :value="display.id" :checked="chosenDisplay?.id === display.id" :disabled="busy" @change="chooseDisplay(display.id)" /><Monitor :size="26" /><span><b>{{ display.label }}</b><small>{{ display.width }} × {{ display.height }}{{ display.isCurrent ? ' · Your control screen' : '' }}</small></span><Check v-if="chosenDisplay?.id === display.id" class="output-choice-check" :size="16" /></label>
              <label class="output-display-tile output-manual-tile" :class="{ selected: manualWindows.has(outputId) }"><input type="radio" :name="setupId + '-display'" value="manual" :checked="manualWindows.has(outputId)" :disabled="busy" @change="chooseDisplay('')" /><AppWindow :size="23" /><span><b>Movable window</b><small>Position it yourself</small></span><Check v-if="manualWindows.has(outputId)" class="output-choice-check" :size="16" /></label>
            </fieldset>
            <p v-if="displaysRead && !displays.length" class="output-setup-hint" role="status">{{ displayMessage }}</p>
            <p v-if="chosenDisplay?.isCurrent" class="output-setup-hint">This is your control screen. Press Esc in the output to return to a window.</p>
          </section>
          <section class="output-setup-card">
            <div class="output-setup-title"><span class="output-step-number">2</span><div><h3>What should it show?</h3><p>Follow your live picture or keep a separate scene here.</p></div></div>
            <fieldset v-if="output" class="output-scene-grid" :disabled="!canOperate || pending"><legend class="sr-only">{{ name }} route</legend>
              <label class="output-scene-tile" :class="{ selected: routeSceneId === '' }"><input type="radio" :name="setupId + '-route'" value="" :checked="routeSceneId === ''" @change="chooseRoute('')" />
                <span class="output-scene-preview" aria-hidden="true"><SceneThumbnail v-if="programScene" :scene="programScene" :sources="sceneSources" /><span v-else class="output-scene-empty"><Radio :size="18" /></span><span class="output-thumb-badge live">Program</span></span>
                <span class="output-scene-name"><b>Follow Program</b><small>{{ programName || 'Waiting for Program' }}</small></span><Check v-if="routeSceneId === ''" class="output-choice-check" :size="14" /></label>
              <label v-if="savedCopy" class="output-scene-tile selected"><input type="radio" :name="setupId + '-route'" :value="savedCopy.id" checked />
                <span class="output-scene-preview" aria-hidden="true"><SceneThumbnail :scene="savedCopy" :sources="sceneSources" /><span class="output-thumb-badge">Saved copy</span></span>
                <span class="output-scene-name"><b>{{ savedCopy.name }}</b><small>Scene was deleted</small></span><Check class="output-choice-check" :size="14" /></label>
              <label v-for="scene in scenes" :key="scene.id" class="output-scene-tile" :class="{ selected: routeSceneId === scene.id }"><input type="radio" :name="setupId + '-route'" :value="scene.id" :checked="routeSceneId === scene.id" @change="chooseRoute(scene.id)" />
                <span class="output-scene-preview" aria-hidden="true"><SceneThumbnail :scene="routeSceneId === scene.id && output.scene ? output.scene : scene" :sources="sceneSources" /></span>
                <span class="output-scene-name"><b>{{ scene.name }}</b><small>{{ routeSceneId === scene.id ? 'Pinned to this screen' : `${scene.layers.length} layer${scene.layers.length === 1 ? '' : 's'}` }}</small></span><Check v-if="routeSceneId === scene.id" class="output-choice-check" :size="14" /></label>
            </fieldset>
            <div class="output-content-summary"><Radio v-if="!output || output.mode === 'program'" :size="17" /><Monitor v-else :size="17" /><div><b>{{ !output || output.mode === 'program' ? programName || 'Waiting for Program' : output.scene?.name || 'Choose a scene' }}</b><p>{{ !output || output.mode === 'program' ? 'Updates whenever you change Program.' : savedCopy ? 'Keeps the last copy of this deleted scene.' : 'Shows this scene, even when Program changes.' }}</p></div></div>
            <PinnedEditsSetting v-if="output?.mode === 'scene'" :output="output" :scenes="scenes" :name="name" :pending="pending" :can-operate="canOperate" @hold="held => emit('hold', outputId, held)" @refresh="emit('refresh', outputId)" />
            <Notice v-if="!hasPicture" tone="info" message="Send content to Program or choose a scene before showing this screen." />
          </section>
          <details v-if="output" class="output-more-settings"><summary><SlidersHorizontal :size="15" />Name &amp; audio<ChevronRight :size="14" /></summary><div class="output-more-body">
            <label class="output-setup-field">Screen name<StudioPropertyInput :value="output.name" :identity="output.id" :pending="pending" :disabled="!canOperate" :aria-label="'Output name ' + output.id" trim nonempty maxlength="100" @commit="(value, id) => emit('rename', id, value)" /></label>
            <div class="output-audio-setting"><div><b>Allow audio</b><p>Unmute the output window or request sound in its viewing link.</p></div><button class="output-switch" role="switch" :aria-checked="output.audioEnabled" :aria-label="(output.audioEnabled ? 'Mute ' : 'Enable ') + name + ' audio'" :disabled="!canOperate || pending" @click="emit('audio', outputId)"><span></span></button></div>
          </div></details>
          <Notice v-if="output?.blanked" tone="warning" message="This screen’s picture is hidden. The audience sees black."><template #actions><button type="button" class="lumen-notice-link output-restore" :disabled="pending" @click="emit('blank', outputId, false)">Restore picture</button></template></Notice>
          <details class="output-details"><summary>Screen help</summary><p>{{ nativeDisplays ? 'Assigned screens open fullscreen. Esc exits; F toggles fullscreen.' : 'Press F or use Fullscreen in the output window.' }} The engine starts when you show a screen.</p><p>Display choices stay on this computer. Content and audio changes apply to this output as you make them.</p></details>
        </div>
      </section>
      <section v-else class="output-share-workspace" aria-label="Link sharing">
        <h3 class="output-step-heading" tabindex="-1">Share a viewing link</h3><p class="output-section-intro">Let another device or app watch without giving it control.</p>
        <label class="output-setup-field output-share-content">What to share<select aria-label="Shared content" :value="outputId" :disabled="busy" @change="setup(($event.target as HTMLSelectElement).value, tab)"><option value="program">Program · {{ programName || 'Waiting for content' }}</option><option v-for="item in outputs" :key="item.id" :value="item.id">Screen: {{ item.name }}</option></select></label>
          <div class="output-setup-card">
            <label class="output-setup-field">Share to<select aria-label="Sharing destination" :value="tab" :disabled="busy" @change="selectTab(($event.target as HTMLSelectElement).value as typeof shareArea)"><option value="computer">This computer · OBS or browser</option><option value="network">Local network · another device</option><option value="external">External · Program only</option></select></label>
            <p class="output-setup-hint">{{ tab === 'computer' ? 'Use this link in OBS or a browser on this computer.' : tab === 'network' ? 'For devices on the same trusted Wi-Fi or Ethernet network.' : 'External sharing always sends Program and Main audio.' }}</p>
            <template v-if="tab === 'computer' || tab === 'network'">
              <label v-if="tab === 'network'" class="output-setup-field">Network interface<select :value="delivery?.host || '127.0.0.1'" :disabled="busy || !delivery" @change="network(($event.target as HTMLSelectElement).value)"><option value="127.0.0.1">Off · this computer only</option><option v-for="item in delivery?.interfaces || []" :key="item.address" :value="item.address">{{ item.label }}</option></select></label>
              <p v-if="tab === 'network' && delivery && !delivery.interfaces.length" class="output-setup-hint" role="status">No network found. Connect Wi-Fi or Ethernet, then reopen setup.</p>
              <div v-if="!hasPicture || studio.status.state !== 'running'" class="output-engine-readiness"><span>{{ !hasPicture ? 'Choose content in Studio or send it to Program first.' : 'Start the engine to send picture and audio.' }}</span><button v-if="hasPicture" class="s-button engine-control" aria-label="Start engine for outputs" :disabled="busy || studio.engineBusy || studio.status.state === 'starting'" @click="action(startEngine)">{{ studio.status.state === 'starting' ? 'Starting…' : 'Start engine' }}</button></div>
              <div v-if="shareUrl" class="output-share-field" data-team-private><label :for="'output-link-' + tab">View-only link</label><div><input :id="'output-link-' + tab" :value="shareUrl" readonly spellcheck="false" @focus="($event.target as HTMLInputElement).select()" /><button class="s-button primary" :disabled="busy" @click="copyLink"><Check v-if="copied" :size="14" /><Copy v-else :size="14" />{{ copied ? 'Copied' : 'Copy' }}</button></div></div>
              <div v-else class="output-primary-action"><span>{{ tab === 'network' && delivery?.host === '127.0.0.1' ? 'Choose a network to enable sharing.' : 'Create a view-only link for this output.' }}</span><button class="s-button primary" :disabled="busy || !delivery || (tab === 'network' && delivery.host === '127.0.0.1')" @click="createLink"><Link2 :size="14" />Create {{ tab === 'network' ? 'network' : 'output' }} link</button></div>
              <template v-if="shareUrl">
                <label class="output-sound-choice"><input v-model="linkSound" type="checkbox" :disabled="outputId !== 'program' && !output?.audioEnabled" /><span>Request sound on open<small v-if="outputId !== 'program' && !output?.audioEnabled">Enable this output’s audio first.</small></span></label>
                <div v-if="link" class="output-link-actions"><span>{{ link.viewers }} viewing</span><button class="output-revoke" :disabled="busy" @click="revoke">Revoke link</button></div>
              </template>
            </template>
            <template v-else>
              <div class="output-external-state"><ShieldCheck :size="18" /><div><b>{{ external?.verified ? 'Private relay verified' : external?.configured ? 'Check your private relay' : 'Relay setup required' }}</b><p>{{ external?.verified ? 'Send Program using Go Live → Lumen Watch.' : external?.configured ? 'Verify the connection before sharing.' : 'Set up a private relay to share beyond your local network.' }}</p></div><button v-if="external?.configured" class="s-button" :disabled="busy" @click="verifyExternal"><RefreshCw :size="13" />{{ external.verified ? 'Check again' : 'Verify relay' }}</button></div>
              <div v-if="shareUrl" class="output-share-field" data-team-private><label for="output-external-link">Private Program link</label><div><input id="output-external-link" :value="shareUrl" readonly spellcheck="false" @focus="($event.target as HTMLInputElement).select()" /><button class="s-button primary" :disabled="busy" @click="copyLink"><Check v-if="copied" :size="14" /><Copy v-else :size="14" />{{ copied ? 'Copied' : 'Copy' }}</button></div></div>
              <label v-if="shareUrl" class="output-sound-choice"><input v-model="linkSound" type="checkbox" />Request sound on open</label>
            </template>
          </div>
          <p v-if="shareUrl" class="output-setup-hint"><ShieldCheck :size="13" />Anyone with this link can view the output.</p>
          <details :key="tab" class="output-details"><summary>{{ tab === 'external' ? 'Relay details' : 'Sharing details' }}</summary><template v-if="tab === 'external'"><p>{{ external?.message || 'Configure your private HTTPS output relay first. Nothing is published automatically.' }}</p><p>External links use Program, including when opened from a pinned screen. Enable Lumen Watch in Go Live to start sending. Rotate the relay’s viewer key to revoke access.</p></template><template v-else><p>This link shows only the output. Viewers cannot control the station. Up to {{ delivery?.perLinkLimit || '—' }} viewers can use each link; revoking it disconnects them.</p><p>Playback starts muted unless sound is requested. The browser may still require a click to play sound. Output mute controls remain in effect.</p><p v-if="tab === 'network'">Use a trusted network. Keep the station private; do not forward the sharing port to the internet.</p></template></details>

      </section>
    </div>
    <!-- Messages and the main action sit outside the scrolling area, so a
         failure is never hidden below the fold or under a sticky bar. -->
    <footer v-if="error || notice || (open && tab === 'display')" class="output-footer">
      <Notice v-if="error" :message="error" />
      <Notice v-if="notice" tone="success" :message="notice" />
      <div v-if="open && tab === 'display'" class="output-primary-action output-screen-action"><span>{{ pending ? 'Saving changes…' : !hasPicture ? 'Choose content before showing this screen.' : !chosenDisplay && !manualWindows.has(outputId) ? 'Choose a screen to continue.' : chosenDisplay && nativeDisplays ? 'Opens fullscreen · Sound starts muted' : 'Opens in a separate window · Sound starts muted' }}</span><button class="s-button primary" :disabled="busy || !canOpenDisplay" @click="openDisplay()"><ArrowUpRight :size="15" />{{ manualWindows.has(outputId) ? 'Open window' : 'Show on screen' }}</button></div>
    </footer>
  </div>
</template>

<style scoped>
.shared-output-content{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;min-width:0;color:var(--text-primary)}
.output-tabs-bar{flex-shrink:0;padding:0 24px 16px;border-bottom:1px solid var(--border-hair)}
.shared-output-content .outputs-panel{margin:0;padding:0;border:0}
.output-workspace{min-width:0}
.output-destination-tabs{display:grid;grid-template-columns:1fr 1fr;gap:4px;background:var(--bg-base);padding:4px;border:1px solid var(--border-hair);border-radius:11px}
.output-destination-tabs>button{display:flex;gap:8px;align-items:center;justify-content:center;min-height:40px;padding:9px;font-size:13px;color:var(--text-muted);border-radius:7px}
.output-destination-tabs>button[aria-selected=true]{background:var(--surface-3);color:var(--text-primary);box-shadow:0 1px 3px #0002}
.shared-output-content .s-button{display:inline-flex;align-items:center;justify-content:center;gap:7px;min-height:36px;padding:8px 12px;border:1px solid var(--border-hair);border-radius:8px;background:var(--surface-2);color:var(--text-primary);font-size:12px;font-weight:500;white-space:nowrap}
.shared-output-content .s-button:hover:not(:disabled){background:var(--bg-hover)}
.shared-output-content .s-button.primary{background:var(--accent);color:var(--bg-base);border-color:transparent}
.shared-output-content .s-button.primary:hover:not(:disabled){filter:brightness(1.07);background:var(--accent)}
.shared-output-content button:disabled{opacity:.45;cursor:not-allowed}
.shared-output-content .s-icon{display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;width:34px;height:36px;border-radius:7px;color:var(--text-muted);background:transparent;border:1px solid transparent}
.shared-output-content .s-icon:hover:not(:disabled){background:var(--bg-hover);color:var(--text-primary);border-color:var(--border-hair)}
.program-output-card{display:flex;align-items:center;gap:14px;padding:12px 14px 12px 12px;margin-bottom:24px;background:var(--surface-2);border:1px solid var(--border-hair);border-radius:11px}.program-output-card p{margin-top:2px;font-size:11px;color:var(--text-muted)}
.program-output-card>div{min-width:0;flex:1}
.output-thumb{position:relative;display:grid;place-items:center;flex-shrink:0;width:120px;aspect-ratio:16/9;overflow:hidden;border:1px solid var(--border-hair);border-radius:7px;background:#0e1215;color:var(--text-subtle)}
.output-row-thumb{align-self:start;width:104px}.output-thumb.dimmed :deep(.scene-thumbnail-content){filter:grayscale(.7) brightness(.35)}
.output-thumb-badge{position:absolute;left:5px;top:5px;display:inline-flex;align-items:center;gap:4px;padding:1px 6px;border-radius:4px;background:#000000b3;font-size:9px;font-weight:600;letter-spacing:.03em;line-height:1.6;color:var(--text-primary)}
.output-thumb-badge.live::before{content:'';width:5px;height:5px;border-radius:50%;background:var(--status-live)}
.output-thumb-hidden{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;gap:5px;font-size:10px;font-weight:550;color:var(--text-primary)}
.output-section-label{font-size:9px;letter-spacing:.13em;color:var(--text-subtle);font-weight:600}.program-output-card h3{font-size:14px;font-weight:550;overflow-wrap:anywhere;margin-top:3px}
.outputs-heading{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:14px}.outputs-heading h2{display:flex;gap:9px;align-items:center;font-size:14px;font-weight:600}.panel-count{display:inline-flex;align-items:center;justify-content:center;min-width:20px;height:20px;background:var(--surface-2);border-radius:5px;color:var(--text-muted);font-size:11px;font-weight:400}.outputs-heading p{font-size:11px;line-height:1.5;color:var(--text-muted);margin-top:4px}
.output-list{display:flex;flex-direction:column;gap:12px}.output-row{display:grid;grid-template-columns:104px minmax(0,1fr) auto;gap:14px;align-items:center;padding:17px 17px 12px;border:1px solid var(--border-hair);border-radius:12px;min-width:0;background:var(--surface-1)}
.output-scene-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(168px,1fr));gap:10px;min-width:0;margin:0;padding:0;border:0}
.output-scene-tile{position:relative;display:flex;flex-direction:column;gap:8px;min-width:0;padding:6px 6px 9px;border:1px solid var(--border-hair);border-radius:10px;background:#ffffff04;cursor:pointer;transition:border-color .14s,background-color .14s}
.output-scene-tile:hover{border-color:var(--border-glow)}.output-scene-tile.selected{border-color:var(--accent);background:var(--selection-fill)}
/* The radio covers its tile, so a click anywhere on the picture chooses it. */
.output-scene-tile>input{position:absolute;inset:0;z-index:1;width:100%;height:100%;margin:0;opacity:0;cursor:inherit}.output-scene-tile:has(input:focus-visible){outline:2px solid var(--accent);outline-offset:2px}
.output-scene-grid:disabled .output-scene-tile{cursor:not-allowed;opacity:.6}
.output-scene-preview{position:relative;display:block;aspect-ratio:16/9;overflow:hidden;border-radius:6px;background:#0e1215}.output-scene-empty{position:absolute;inset:0;display:grid;place-items:center;color:var(--text-subtle)}
.output-scene-name{display:flex;flex-direction:column;gap:1px;min-width:0;padding:0 3px}.output-scene-name b{overflow:hidden;font-size:12px;font-weight:550;text-overflow:ellipsis;white-space:nowrap}.output-scene-name small{overflow:hidden;font-size:10px;color:var(--text-muted);text-overflow:ellipsis;white-space:nowrap}
.output-scene-tile .output-choice-check{position:absolute;top:12px;right:12px;width:20px;height:20px;padding:3px;border-radius:50%;background:var(--accent);color:var(--accent-foreground);box-shadow:0 1px 4px #0006}
.output-row-identity{min-width:0}.output-row-identity h3{font-size:14px;font-weight:550;overflow-wrap:anywhere;line-height:1.4}.output-display-caption{font-size:12px;color:var(--text-muted);margin-top:3px;overflow-wrap:anywhere}.output-route-caption{font-size:11px;color:var(--text-subtle);line-height:1.5;margin-top:7px;overflow-wrap:anywhere}.output-edits-caption{display:flex;align-items:center;gap:6px;margin-top:4px;font-size:11px;line-height:1.5;color:var(--text-muted)}.output-edits-caption>span{width:6px;height:6px;flex-shrink:0;border-radius:50%;background:currentColor}.output-edits-caption.is-current{color:var(--status-ready)}.output-edits-caption.is-waiting{color:var(--status-pending)}.output-row-actions{display:flex;align-items:center;justify-content:flex-end;gap:4px}
.output-row-footer{grid-column:2/-1;display:flex;align-items:center;justify-content:space-between;gap:12px;padding-top:10px;border-top:1px solid var(--border-hair)}.output-status{display:flex;align-items:center;gap:6px;font-size:10px;color:var(--text-muted)}.output-status>span{width:5px;height:5px;border-radius:50%;background:var(--text-subtle)}.output-status.attention{color:#d8bb7b}.output-status.attention>span{background:currentColor}
.output-visibility{display:inline-flex;gap:6px;align-items:center;color:var(--text-muted);font-size:11px;min-height:26px}.output-visibility:hover{color:var(--text-primary)}.output-visibility[aria-pressed=true]{color:var(--accent)}
.output-overview-help{display:flex;align-items:center;gap:7px;font-size:11px;color:var(--text-subtle);margin-top:17px;line-height:1.6}.output-overview-help svg{flex-shrink:0}
.output-setup-navigation{display:flex;align-items:center;gap:10px;margin-bottom:18px;min-width:0}.output-setup-navigation>svg{color:var(--text-subtle);flex-shrink:0}.output-setup-navigation h3{font-size:13px;font-weight:550;overflow-wrap:anywhere;min-width:0}.output-back{display:inline-flex;align-items:center;gap:7px;color:var(--text-muted);font-size:12px;padding:5px 0;flex-shrink:0}.output-back:hover{color:var(--text-primary)}
.output-step-heading:focus{outline:none}.output-setup-body{display:flex;flex-direction:column;gap:14px;min-width:0}.output-setup-card{display:flex;flex-direction:column;gap:16px;padding:19px;border:1px solid var(--border-hair);border-radius:12px;min-width:0}
.output-setup-title{display:flex;gap:11px;align-items:center}.output-setup-title>div{flex:1;min-width:0}.output-step-number{display:grid;place-items:center;flex-shrink:0;width:26px;height:26px;border:1px solid var(--border-hair);border-radius:50%;background:var(--surface-2);font-size:11px;color:var(--text-muted)}.output-setup-title h3{font-size:13px;font-weight:550;margin-bottom:4px}.output-setup-title p{font-size:11px;line-height:1.5;color:var(--text-muted)}.output-refresh{flex-shrink:0}
.output-display-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:9px;min-width:0}.output-display-tile{position:relative;display:flex;align-items:center;gap:13px;min-width:0;min-height:92px;border:1px solid var(--border-hair);border-radius:9px;padding:17px 26px 17px 13px;background:var(--surface-2);cursor:pointer}.output-display-tile>input{position:absolute;width:1px;height:1px;opacity:0;left:12px;top:12px}.output-display-tile>svg{flex-shrink:0;color:var(--text-muted)}.output-display-tile>span{min-width:0}.output-display-tile b{display:block;font-size:12px;font-weight:500;line-height:1.4;overflow-wrap:anywhere}.output-display-tile small{display:block;font-size:10px;line-height:1.6;color:var(--text-muted);margin-top:5px}.output-display-tile.selected{background:var(--selection-fill);border-color:var(--accent)}.output-display-tile.selected>svg{color:var(--accent)}.output-display-tile:focus-within{outline:2px solid var(--accent);outline-offset:2px}.output-display-tile .output-choice-check{position:absolute;top:9px;right:9px;color:var(--accent)}.output-manual-tile{grid-column:1/-1;min-height:55px;padding-top:12px;padding-bottom:12px;background:transparent;border-style:dashed}.output-manual-tile small{margin-top:2px}.output-manual-tile.selected{border-style:solid}.output-display-tile:has(input:disabled){cursor:wait;opacity:.6}
.output-content-summary{display:flex;align-items:center;gap:10px;min-width:0;padding:2px 0}.output-content-summary>svg{color:var(--text-muted);flex-shrink:0}.output-content-summary>div{min-width:0;flex:1}.output-content-summary b{font-size:12px;font-weight:500;overflow-wrap:anywhere}.output-content-summary p{font-size:11px;line-height:1.5;color:var(--text-muted);margin-top:4px}
.output-setup-field,.output-share-field{display:flex;flex-direction:column;gap:7px;font-size:11px;color:var(--text-muted);min-width:0}.output-setup-field :is(select,input),.output-share-field input{width:100%;min-width:0;min-height:38px;border:1px solid var(--border-hair);border-radius:7px;padding:9px 11px;background:var(--surface-2);color:var(--text-primary);font-size:12px}.output-share-field>div{display:flex;gap:8px;min-width:0}.output-share-field input{flex:1;font-family:ui-monospace,monospace;font-size:11px}.output-share-field .s-button{flex-shrink:0}
.output-more-settings{border:1px solid var(--border-hair);border-radius:10px}.output-more-settings>summary{display:flex;align-items:center;gap:9px;list-style:none;padding:13px 16px;font-size:12px;color:var(--text-muted);cursor:pointer}.output-more-settings>summary::-webkit-details-marker{display:none}.output-more-settings>summary>svg:last-child{margin-left:auto;transition:transform .15s}.output-more-settings[open]>summary>svg:last-child{transform:rotate(90deg)}.output-more-body{display:grid;gap:18px;padding:4px 16px 17px}.output-audio-setting{display:flex;align-items:center;justify-content:space-between;gap:18px}.output-audio-setting b{font-size:12px;font-weight:500}.output-audio-setting p{font-size:11px;color:var(--text-muted);line-height:1.6;margin-top:4px}.output-switch{width:34px;height:20px;flex-shrink:0;background:var(--surface-3);border:1px solid var(--border-hair);border-radius:12px;padding:2px}.output-switch>span{display:block;background:var(--text-muted);width:14px;height:14px;border-radius:50%;transition:transform .15s}.output-switch[aria-checked=true]{background:var(--accent);border-color:var(--accent)}.output-switch[aria-checked=true]>span{background:var(--bg-base);transform:translateX(14px)}
.output-primary-action{display:flex;align-items:center;justify-content:space-between;gap:12px}.output-primary-action>span{font-size:11px;line-height:1.6;color:var(--text-muted)}.output-primary-action>.s-button{flex-shrink:0}.output-screen-action>.s-button{min-height:40px;padding-inline:17px}
.output-engine-readiness{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px;border-radius:7px;background:var(--surface-2);font-size:12px;color:var(--text-muted);line-height:1.5}.output-engine-readiness .s-button{flex-shrink:0}
.output-share-workspace{display:flex;flex-direction:column;gap:16px}.output-share-workspace>.output-step-heading{font-size:16px;font-weight:550}.output-section-intro{font-size:12px;line-height:1.6;color:var(--text-muted);margin-top:-10px}.output-share-content{margin-bottom:2px}
.output-setup-hint{font-size:11px;color:var(--text-muted);line-height:1.6;display:flex;align-items:flex-start;gap:6px}.output-setup-hint svg{flex-shrink:0;margin-top:2px}.output-sound-choice{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--text-primary)}.output-sound-choice input{accent-color:var(--accent)}.output-sound-choice small{display:block;margin-top:3px;color:var(--text-muted);font-size:11px}.output-link-actions{display:flex;align-items:center;justify-content:space-between;font-size:11px;color:var(--text-muted)}.output-revoke{padding:4px 0;text-decoration:underline;text-underline-offset:3px}
.output-details{font-size:11px;color:var(--text-muted);line-height:1.6}.output-details summary{cursor:pointer;list-style-position:inside;width:fit-content;padding:4px 0;color:var(--text-primary)}.output-details p{margin-top:9px;max-width:65ch}.output-external-state{display:flex;gap:10px;align-items:flex-start;color:var(--text-muted);padding:12px;background:var(--surface-2);border-radius:7px}.output-external-state>svg{flex-shrink:0;margin-top:2px}.output-external-state>div{flex:1;min-width:0}.output-external-state b{font-size:12px;color:var(--text-primary);font-weight:550}.output-external-state p{font-size:11px;line-height:1.6;margin-top:4px}
.output-footer{flex-shrink:0;display:flex;flex-direction:column;gap:10px;padding:14px 24px;border-top:1px solid var(--border-hair);background:rgba(255,255,255,.018)}.output-overview-notice{margin-top:12px}.output-restore:disabled{opacity:.45}
.shared-output-content :is(button,input,select,summary):focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media(max-width:620px){.output-tabs-bar{padding:0 18px 14px}.output-footer{padding:12px 18px}.output-row{grid-template-columns:84px minmax(0,1fr);padding:14px;gap:12px}.output-row-thumb{width:84px}.program-output-card .output-thumb{width:96px}.output-scene-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.output-row-actions{grid-column:1/-1;justify-content:flex-start}.output-row-actions>.s-button{flex:1}.output-row-footer{grid-column:1/-1}.outputs-heading{align-items:flex-start}.outputs-heading p{max-width:28ch}.output-setup-card{padding:14px}.output-setup-title{display:grid;grid-template-columns:26px minmax(0,1fr);align-items:start}.output-refresh{grid-column:2;margin-left:0;justify-self:start}.output-display-grid{grid-template-columns:1fr}.output-display-tile{min-height:68px}.output-setup-navigation{gap:8px}.output-primary-action{flex-wrap:wrap}.output-screen-action{flex-direction:column;align-items:stretch}.output-content-summary{flex-wrap:wrap}.output-external-state{flex-wrap:wrap}.output-share-field>div{flex-wrap:wrap}.output-share-field input{flex-basis:100%}.output-share-field .s-button{margin-left:auto}.output-engine-readiness{flex-wrap:wrap}}
@media(pointer:coarse){.shared-output-content .s-button,.shared-output-content .s-icon,.output-visibility,.output-back,.output-revoke{min-height:40px}.output-switch{height:26px;width:40px;padding:5px}.output-switch>span{width:14px;height:14px}}
@media(prefers-reduced-motion:reduce){.output-switch>span,.output-more-settings>summary>svg:last-child{transition:none}}
</style>
