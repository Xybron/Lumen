<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Radio, VolumeX } from 'lucide-vue-next';
import MobileProgramMonitor from './MobileProgramMonitor.vue';
import RemoteScenePreview from './RemoteScenePreview.vue';
import type { MobileAction, MobileSnapshot } from '../../../../shared/mobile-controller';
const props = defineProps<{ snapshot: MobileSnapshot | null; fresh: boolean; canControl: boolean; leaseOwned: boolean }>();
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
watch(() => props.fresh && props.leaseOwned, value => { if (!value) quick.value = false; });
function take(kind: 'cut' | 'fade', sceneId = selectedId.value) {
  if (!ready.value || !scenes.value.some(scene => scene.id === sceneId)) return;
  emit('command', { type: 'scene-take', sceneId, transition: kind, durationMs: 500 });
}
function select(sceneId: string) { selectedId.value = sceneId; if (quick.value) take(transition.value, sceneId); }
</script>
<template>
  <section class="remote-multiview" aria-label="Remote Multiview">
    <!-- One shared scene atlas, one decoder. The visible tiles only crop pixels. -->
    <div v-if="fresh && running && permitted" class="remote-atlas-source" aria-hidden="true"><MobileProgramMonitor :key="layoutKey" ref="atlas" output-id="multiview" @ready="atlasReady = $event" /></div>
    <div class="remote-monitor-row">
      <article class="remote-monitor program"><div class="remote-monitor-title"><b><i />Program</b><span>{{ snapshot?.production.program?.name || 'Nothing live' }}</span><VolumeX :size="12" /></div><div class="remote-monitor-picture"><MobileProgramMonitor v-if="fresh && running && permitted" @ready="monitorReady = $event" /><div v-if="!monitorReady || !fresh || !running" class="remote-monitor-empty">{{ running ? 'Connecting live monitor…' : 'Engine is offline' }}</div></div></article>
      <article class="remote-monitor selected"><div class="remote-monitor-title"><b><i />Preview</b><span>{{ selected?.name || 'Select a scene' }}</span></div><div class="remote-monitor-picture"><RemoteScenePreview :video="atlas?.video ?? null" :index="selectedIndex" :count="scenes.length" :ready="atlasReady && fresh" :running="running" /></div></article>
    </div>
    <div class="remote-scenes-scroll" aria-label="Scene list" tabindex="0">
      <div class="remote-section-heading"><h1>Scenes <span>{{ scenes.length }}</span></h1><small>{{ running && atlasReady ? 'Rendered previews' : 'Previews connect with the engine' }}</small></div>
      <div class="remote-scene-grid"><button v-for="(scene, index) in scenes" :key="scene.id" class="mobile-scene-tile" :class="{ preview: scene.id === selectedId, program: scene.id === snapshot?.production.programId }" :disabled="!fresh || !permitted || (quick && !ready)" :aria-label="`${quick ? 'Send live' : 'Select'} ${scene.name}`" :aria-pressed="scene.id === selectedId" @click="select(scene.id)"><div class="mobile-scene-tile-picture"><RemoteScenePreview :video="atlas?.video ?? null" :index="index" :count="scenes.length" :ready="atlasReady && fresh" :running="running" /><div class="mobile-scene-badges"><span v-if="scene.id === snapshot?.production.programId" class="program">Live</span><span v-else-if="scene.id === selectedId" class="preview">Selected</span></div></div><b>{{ scene.name }}</b></button></div>
      <p v-if="!scenes.length" class="mobile-empty">Add your service scenes in Studio.</p>
    </div>
    <footer class="remote-take-bar" aria-label="Scene switching">
      <div class="remote-take-target"><b>{{ selected?.name || 'Select a scene' }}</b><small>{{ !permitted ? 'Scene access not enabled' : !running ? 'Start the engine in Studio' : !leaseOwned ? 'Take control to switch' : quick ? 'Tap a scene to send it live' : 'Your selection stays on this device' }}</small></div>
      <select aria-label="Switch mode" :value="quick ? 'quick' : 'review'" :disabled="!ready" @change="quick = ($event.target as HTMLSelectElement).value === 'quick'"><option value="review">Preview &amp; Take</option><option value="quick">Quick Switch</option></select>
      <div v-if="!quick" class="remote-take-actions"><button class="mobile-button" :disabled="!ready || !selected" @click="take('cut')">Cut</button><button class="mobile-button primary" :disabled="!ready || !selected" @click="take('fade')">Fade <small>0.5s</small></button></div>
      <template v-else><select aria-label="Tap transition" v-model="transition"><option value="fade">Fade · 0.5s</option><option value="cut">Cut</option></select><span class="remote-quick-badge"><Radio :size="14" />Taps go live</span></template>
    </footer>
  </section>
</template>
<style scoped>
.remote-multiview{height:100%;min-height:0;display:grid;grid-template-rows:auto minmax(0,1fr) auto;position:relative;gap:12px}.remote-atlas-source{position:absolute;width:1px;height:1px;overflow:hidden;opacity:.001;pointer-events:none;left:0;top:0}.remote-monitor-row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;max-width:880px;width:100%;margin:auto}.remote-monitor{min-width:0;border:1px solid var(--border-hair);border-radius:12px;overflow:hidden;background:var(--surface-1)}.remote-monitor-title{display:flex;align-items:center;gap:7px;padding:9px 10px;font-size:10px;min-width:0}.remote-monitor-title b{display:flex;gap:5px;align-items:center;font-weight:550}.remote-monitor-title i{width:5px;height:5px;border-radius:50%;background:var(--accent)}.program .remote-monitor-title i{background:var(--status-live)}.remote-monitor-title span{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--text-muted);flex:1}.remote-monitor-title svg{flex-shrink:0;color:var(--text-muted)}.remote-monitor-picture{position:relative;aspect-ratio:16/9;max-height:24dvh;background:#090b0e}.remote-monitor-empty{position:absolute;inset:0;display:grid;place-items:center;font-size:11px;color:var(--text-muted);text-align:center;padding:12px}.remote-scenes-scroll{min-height:0;overflow:auto;overscroll-behavior:contain;padding:0 2px 8px}.remote-section-heading{display:flex;align-items:center;justify-content:space-between;margin:0 0 10px;gap:8px}.remote-section-heading h1{font-size:14px;font-weight:550;margin:0}.remote-section-heading h1 span{color:var(--text-subtle);margin-left:5px;font-size:11px}.remote-section-heading small{color:var(--text-subtle);font-size:10px}.remote-scene-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}.remote-take-bar{display:flex;align-items:center;gap:12px;border-top:1px solid var(--border-hair);padding:12px 0 2px;background:var(--bg-base);min-width:0}.remote-take-target{flex:1;min-width:0;display:grid;gap:4px}.remote-take-target b{font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:550}.remote-take-target small{font-size:10px;color:var(--text-subtle)}.remote-take-bar select{min-height:44px;max-width:160px;font-size:12px;background:var(--surface-1);border:1px solid var(--border-hair);border-radius:9px;padding:8px 34px 8px 10px;color:var(--text-primary)}.remote-take-actions{display:flex;gap:8px}.remote-take-actions button{min-width:90px;min-height:44px;padding:10px 14px;font-size:14px}.remote-take-actions small{opacity:.65;font-size:10px}.remote-quick-badge{color:var(--accent);font-size:11px;display:flex;align-items:center;gap:5px}
@media(max-width:899px){.remote-scene-grid{grid-template-columns:repeat(3,minmax(0,1fr))}}
@media(max-width:600px){.remote-scene-grid{grid-template-columns:repeat(2,minmax(0,1fr))}.remote-monitor-title{flex-wrap:wrap;gap:4px;padding:7px 8px}.remote-monitor-title span{flex-basis:75%;font-size:9px}.remote-take-bar{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:8px;padding-top:8px}.remote-take-target{grid-column:1/-1;display:flex;justify-content:space-between;gap:10px}.remote-take-target small{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:55%}.remote-take-bar select{width:100%;max-width:none;font-size:11px}.remote-take-actions button{min-width:72px;padding:10px}.remote-quick-badge{grid-column:1/-1}.remote-monitor-picture{max-height:18dvh}}
@media(orientation:landscape) and (max-height:600px){.remote-multiview{grid-template-columns:minmax(220px,.8fr) minmax(0,1.2fr);grid-template-rows:minmax(0,1fr) auto;gap:8px 14px}.remote-monitor-row{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));align-self:start}.remote-monitor-title{flex-wrap:wrap;padding:6px}.remote-monitor-title span{flex-basis:100%}.remote-monitor-picture{max-height:25dvh}.remote-scene-grid{grid-template-columns:repeat(3,minmax(0,1fr))}.remote-take-bar{grid-column:1/-1;padding-top:7px}.remote-take-target small{display:none}.remote-take-actions button{min-width:72px}.remote-section-heading{margin-bottom:7px}}
@media(max-width:600px),(orientation:landscape) and (max-height:600px){.remote-monitor-title{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-rows:auto auto;row-gap:5px;min-height:43px}.remote-monitor-title b{grid-column:1;grid-row:1}.remote-monitor-title span{grid-column:1/-1;grid-row:2}.remote-monitor-title svg{grid-column:2;grid-row:1}}
</style>
