<script setup lang="ts">
import EmptyStateIcon from '@/components/empty-state/EmptyStateIcon.vue';
import { computed, ref, watch } from 'vue';
import { Radio, VolumeX } from 'lucide-vue-next';
import MobileProgramMonitor from './MobileProgramMonitor.vue';
import RemoteScenePreview from './RemoteScenePreview.vue';
import type { MobileAction, MobileSnapshot } from '../../../../shared/mobile-controller';
const props = defineProps<{ active: boolean; snapshot: MobileSnapshot | null; fresh: boolean; canControl: boolean; leaseOwned: boolean }>();
const emit = defineEmits<{ command: [action: MobileAction] }>();
const selectedId = ref(''), quick = ref(false), transition = ref<'cut' | 'fade'>('fade'), monitorReady = ref(false), atlasReady = ref(false);
const atlas = ref<{ video: HTMLVideoElement | null } | null>(null);
const scenes = computed(() => props.snapshot?.production.scenes ?? []);
const layoutKey = computed(() => scenes.value.map(scene => scene.id).join('|'));
const selectedIndex = computed(() => scenes.value.findIndex(scene => scene.id === selectedId.value));
const selected = computed(() => scenes.value[selectedIndex.value] ?? null);
const permitted = computed(() => props.snapshot?.device.permissions.studio === true);
const running = computed(() => props.snapshot?.engine.state === 'running');
const ready = computed(() => props.canControl && permitted.value && running.value);
watch(scenes, value => { if (!value.some(scene => scene.id === selectedId.value)) selectedId.value = value.find(scene => scene.id === props.snapshot?.production.previewSceneId)?.id ?? value[0]?.id ?? ''; }, { immediate: true });
watch(layoutKey, () => { atlasReady.value = false; });
watch(() => props.active && props.fresh && props.leaseOwned, value => { if (!value) quick.value = false; });
watch(() => props.active && props.fresh && running.value, () => { monitorReady.value = false; atlasReady.value = false; });
function take(kind: 'cut' | 'fade', sceneId = selectedId.value) {
  if (!ready.value || !scenes.value.some(scene => scene.id === sceneId)) return;
  emit('command', { type: 'scene-take', sceneId, transition: kind, durationMs: 500 });
}
function select(sceneId: string) { selectedId.value = sceneId; if (quick.value) take(transition.value, sceneId); }
</script>
<template>
  <section class="remote-multiview" aria-label="Remote Multiview">
    <!-- One shared scene atlas, one decoder. The visible tiles only crop pixels. -->
    <div v-if="active && fresh && running && permitted" class="remote-atlas-source" aria-hidden="true"><MobileProgramMonitor :key="layoutKey" ref="atlas" output-id="multiview" @ready="atlasReady = $event" /></div>
    <div class="remote-monitor-row">
      <article class="remote-monitor program"><div class="remote-monitor-title"><b><i />Program</b><span>{{ snapshot?.production.program?.name || (permitted ? 'Nothing live' : 'Not shown on this device') }}</span><VolumeX :size="12" /></div><div class="remote-monitor-picture"><MobileProgramMonitor v-if="active && fresh && running && permitted" @ready="monitorReady = $event" /><div v-if="!monitorReady || !fresh || !running" class="remote-monitor-empty">{{ !permitted ? 'Scene access not enabled' : !fresh ? 'Waiting for your station' : running ? 'Connecting live monitor…' : 'Start the engine in Studio' }}</div></div></article>
      <article class="remote-monitor selected"><div class="remote-monitor-title"><b><i />Preview</b><span>{{ selected?.name || (permitted ? 'Select a scene' : 'Not shown on this device') }}</span></div><div class="remote-monitor-picture"><RemoteScenePreview :video="atlas?.video ?? null" :index="selectedIndex" :count="scenes.length" :ready="atlasReady && fresh && active" :running="running" :note="permitted ? '' : 'Scene access not enabled'" /></div></article>
    </div>
    <div class="remote-scenes-scroll" aria-label="Scene list" tabindex="0">
      <div class="remote-section-heading"><div><h1>Scenes <span>{{ scenes.length }}</span></h1><small>{{ quick ? 'Taps send live' : 'Tap to preview' }}</small></div><select aria-label="Switch mode" :value="quick ? 'quick' : 'review'" :disabled="!ready" @change="quick = ($event.target as HTMLSelectElement).value === 'quick'"><option value="review">Preview &amp; Take</option><option value="quick">Quick Switch</option></select></div>
      <div class="remote-scene-grid"><button v-for="(scene, index) in scenes" :key="scene.id" class="mobile-scene-tile" :class="{ preview: scene.id === selectedId, program: scene.id === snapshot?.production.programId }" :disabled="!fresh || !permitted || (quick && !ready)" :aria-label="`${quick ? 'Send live' : 'Select'} ${scene.name}`" :aria-pressed="scene.id === selectedId" @click="select(scene.id)"><div class="mobile-scene-tile-picture"><RemoteScenePreview :video="atlas?.video ?? null" :index="index" :count="scenes.length" :ready="atlasReady && fresh && active" :running="running" /><div class="mobile-scene-badges"><span v-if="scene.id === snapshot?.production.programId" class="program">Live</span><span v-else-if="scene.id === selectedId" class="preview">Selected</span></div></div><b>{{ scene.name }}</b></button></div>
      <div v-if="!scenes.length" class="mobile-empty"><EmptyStateIcon subject="studio" /><p>{{ permitted ? 'Add your service scenes in Studio.' : 'Scene access is not enabled. The station operator can enable it when pairing this device.' }}</p></div>
    </div>
    <footer class="remote-take-bar" aria-label="Scene switching">
      <div class="remote-take-target"><span>Ready to send</span><b>{{ selected?.name || 'Select a scene' }}</b><small>{{ !permitted ? 'Scene access not enabled' : !running ? 'Start the engine in Studio' : !leaseOwned ? 'Take control to switch' : quick ? 'Tap a scene to send it live' : 'Not live until you Cut or Fade' }}</small></div>

      <div v-if="!quick" class="remote-take-actions"><button class="mobile-button" :disabled="!ready || !selected" @click="take('cut')">Cut</button><button class="mobile-button primary" :disabled="!ready || !selected" @click="take('fade')">Fade <small>0.5s</small></button></div>
      <template v-else><select aria-label="Tap transition" v-model="transition"><option value="fade">Fade · 0.5s</option><option value="cut">Cut</option></select><span class="remote-quick-badge"><Radio :size="14" />Taps go live</span></template>
    </footer>
  </section>
</template>
<style scoped>
.remote-multiview { height:100%; min-height:0; display:grid; grid-template-rows:auto minmax(0,1fr) auto; grid-template-areas:"monitors" "scenes" "actions"; position:relative; gap:14px; }
.remote-atlas-source { position:absolute; width:1px; height:1px; overflow:hidden; opacity:.001; pointer-events:none; left:0; top:0; }
.remote-monitor-row { grid-area:monitors; display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; width:100%; max-width:880px; margin:auto; }
.remote-monitor { min-width:0; border:1px solid var(--border-hair); border-radius:12px; overflow:hidden; background:var(--surface-1); }
.remote-monitor.program { border-color:var(--status-live-border); }
.remote-monitor.selected { border-color:color-mix(in srgb,var(--accent) 25%,transparent); }
.remote-monitor-title { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:5px; padding:9px 11px; font-size:11px; min-width:0; }
.remote-monitor-title b { display:flex; gap:6px; align-items:center; font-weight:550; }
.remote-monitor-title i { width:6px; height:6px; border-radius:50%; background:var(--accent); }
.program .remote-monitor-title i { background:var(--status-live); }
.remote-monitor-title span { grid-row:2; grid-column:1/-1; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; color:var(--text-muted); }
.remote-monitor-title svg { grid-row:1; grid-column:2; color:var(--text-muted); }
.remote-monitor-picture { position:relative; aspect-ratio:16/9; max-height:23dvh; background:#090b0e; }
.remote-monitor-empty { position:absolute; inset:0; display:grid; place-items:center; font-size:12px; line-height:1.5; color:var(--text-muted); text-align:center; padding:12px; }
.remote-scenes-scroll { grid-area:scenes; min-height:0; min-width:0; overflow:auto; overscroll-behavior:contain; padding:0 2px 8px; scroll-padding-top:70px; }
.remote-section-heading { display:flex; align-items:center; justify-content:space-between; margin:0 0 12px; padding-bottom:8px; gap:10px; position:sticky; top:0; z-index:1; background:var(--bg-base); }
.remote-section-heading h1 { font-size:16px; font-weight:550; margin:0; }
.remote-section-heading h1 span { color:var(--text-subtle); margin-left:5px; font-size:12px; }
.remote-section-heading small { display:block; margin-top:4px; color:var(--text-muted); font-size:11px; line-height:1.5; }
.remote-section-heading select,.remote-take-bar select { min-height:44px; min-width:0; max-width:160px; flex-shrink:0; font-size:13px; background-color:var(--surface-1); border:1px solid var(--border-hair); border-radius:9px; padding:9px 36px 9px 10px; color:var(--text-primary); }
.remote-scene-grid { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; }
.remote-scene-grid .mobile-scene-tile { min-height:64px; }
.remote-scene-grid .mobile-scene-tile>b { padding:11px 12px; font-size:13px; line-height:1.4; }
.remote-take-bar { grid-area:actions; display:flex; align-items:center; gap:12px; border:1px solid var(--border-hair); border-radius:12px; padding:12px; background:var(--surface-1); min-width:0; }
.remote-take-target { flex:1; min-width:0; display:grid; gap:4px; }
.remote-take-target>span { color:var(--text-muted); font-size:10px; }
.remote-take-target b { font-size:14px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; font-weight:550; }
.remote-take-target small { font-size:11px; color:var(--text-muted); line-height:1.5; }
.remote-take-actions { display:flex; gap:8px; }
.remote-take-actions button { min-width:92px; min-height:48px; padding:12px 16px; font-size:15px; }
.remote-take-actions small { opacity:.7; font-size:11px; }
.remote-quick-badge { color:var(--accent); font-size:12px; display:flex; align-items:center; gap:6px; }
@media(max-width:1000px) { .remote-scene-grid { grid-template-columns:repeat(3,minmax(0,1fr)); } }
@media(max-width:600px) {
 .remote-multiview { gap:10px; }
 .remote-monitor-title { padding:8px 9px; font-size:11px; }
 .remote-monitor-picture { max-height:18dvh; }
 .remote-scene-grid { grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
 .remote-section-heading small { max-width:155px; }
 .remote-section-heading select { max-width:155px; font-size:12px; }
 .remote-take-bar { display:grid; grid-template-columns:1fr; gap:10px; padding:12px; }
 .remote-take-target { grid-template-columns:minmax(0,1fr) auto; gap:4px 8px; align-items:center; }
 .remote-take-target>span { display:none; }
 .remote-take-target b { font-size:13px; }
 .remote-take-target small { font-size:10px; max-width:138px; text-align:right; }
 .remote-take-actions { display:grid; grid-template-columns:1fr 1fr; }
 .remote-take-actions button { min-width:0; }
 .remote-take-bar select { max-width:none; width:100%; }
 .remote-quick-badge { justify-content:center; }
}
@media(orientation:landscape) and (max-height:600px) {
 .remote-multiview { grid-template-columns:minmax(220px,.9fr) minmax(0,1.4fr); grid-template-rows:minmax(0,1fr) auto; grid-template-areas:"monitors scenes" "actions scenes"; gap:10px 14px; }
 .remote-monitor-row { align-self:center; gap:8px; }
 .remote-monitor-title { padding:7px 8px; font-size:10px; }
 .remote-monitor-picture { max-height:26dvh; }
 .remote-scene-grid { grid-template-columns:repeat(2,minmax(0,1fr)); gap:8px; }
 .remote-section-heading { margin-bottom:8px; padding-bottom:6px; }
 .remote-section-heading small { display:none; }
 .remote-section-heading select { max-width:150px; font-size:12px; }
 .remote-take-bar { display:grid; grid-template-columns:1fr; gap:8px; padding:10px; }
 .remote-take-target { display:block; }
 .remote-take-target>span,.remote-take-target small { display:none; }
 .remote-take-target b { display:block; font-size:12px; }
 .remote-take-actions { display:grid; grid-template-columns:1fr 1fr; }
 .remote-take-actions button { min-width:0; min-height:44px; padding:10px; font-size:14px; }
 .remote-take-bar select { max-width:none; }
 .remote-scene-grid .mobile-scene-tile>b { padding:8px 10px; font-size:12px; }
 .remote-quick-badge { justify-content:center; font-size:11px; }
}
@media(orientation:landscape) and (max-height:600px) and (min-width:800px) { .remote-scene-grid { grid-template-columns:repeat(3,minmax(0,1fr)); } }
@media(orientation:landscape) and (max-height:600px) and (max-width:700px) {
 .remote-multiview { grid-template-columns:minmax(190px,.9fr) minmax(0,1fr); gap:8px; }
 .remote-monitor-title span { display:none; }
 .remote-monitor-title { grid-template-rows:auto; }
 .remote-section-heading { flex-wrap:wrap; gap:5px; }
 .remote-section-heading select { width:100%; max-width:none; }
 .remote-scene-grid { grid-template-columns:1fr; }
}
</style>
