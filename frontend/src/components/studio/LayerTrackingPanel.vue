<script setup lang="ts">
import { computed } from 'vue';
import { ChevronDown, ScanFace } from 'lucide-vue-next';
import { useStudioStore } from '@/stores/studio';
import { layerPixelBox } from '@/lib/studio/layer-crop';
import { followSpeed, layerVisibleWindow } from '@/lib/studio/speaker-tracking/framing';
import type { LayerTracking, SceneLayer, SpeakerFollowSpeed } from '../../../../shared/production';

const props = defineProps<{ layer: SceneLayer; sceneId: string }>();
const studio = useStudioStore();

const speeds: readonly { id: SpeakerFollowSpeed; label: string; hint: string }[] = [
  { id: 'gentle', label: 'Gentle', hint: 'Lets the speaker drift further and pans slowly' },
  { id: 'normal', label: 'Normal', hint: 'Balanced for preaching' },
  { id: 'quick', label: 'Quick', hint: 'Recentres sooner for a speaker who walks a lot' },
];

const enabled = computed(() => props.layer.tracking?.enabled === true);
const speed = computed(() => followSpeed(props.layer.tracking));
// The camera's real size is known only to the engine; a 16:9 picture is the usual case.
const hasRoom = computed(() => props.layer.fit === 'cover' && !!layerVisibleWindow(props.layer, layerPixelBox(props.layer), 1920, 1080));
const onProgram = computed(() => studio.state?.program?.id === props.sceneId);
// Tracking changes apply at once to this scene's copies on Program and pinned
// outputs. A copy taken before that (or before this layer changed) can differ.
const liveCopies = computed(() => {
  const state = studio.state;
  if (!state) return [];
  return [state.program, ...state.outputs.map(output => output.scene)]
    .filter(scene => scene?.id === props.sceneId)
    .map(scene => scene?.layers.find(item => item.id === props.layer.id && item.sourceId === props.layer.sourceId))
    .filter((layer): layer is SceneLayer => !!layer);
});
const sameTracking = (a?: LayerTracking | null, b?: LayerTracking | null) =>
  (a?.enabled === true) === (b?.enabled === true) && (a?.enabled !== true || followSpeed(a) === followSpeed(b));
const liveDiffers = computed(() => liveCopies.value.some(copy => !sameTracking(copy.tracking, props.layer.tracking)));
const status = computed(() => {
  if (!enabled.value) return '';
  if (studio.status.state !== 'running') return 'Starts following when the Studio engine is running.';
  const live = props.layer.sourceId ? studio.status.tracking?.[props.layer.sourceId] : undefined;
  if (!live || live.state === 'loading') return 'Loading speaker detection…';
  if (live.state === 'error') return live.error || 'Speaker detection is unavailable.';
  if (live.state !== 'following') return 'Looking for a speaker in the camera picture.';
  return onProgram.value && !liveDiffers.value ? 'Following the speaker, live on Program.' : 'Following the speaker.';
});
const statusTone = computed(() => {
  const live = props.layer.sourceId ? studio.status.tracking?.[props.layer.sourceId] : undefined;
  return studio.status.state === 'running' ? live?.state ?? 'loading' : 'idle';
});

function toggle() {
  if (props.layer.locked) return;
  void studio.updateLayerTracking(props.layer.id, { enabled: !enabled.value }, props.sceneId).catch(() => {});
}
function applyLive() {
  if (props.layer.locked) return;
  void studio.updateLayerTracking(props.layer.id, {}, props.sceneId).catch(() => {});
}
function setSpeed(follow: SpeakerFollowSpeed) {
  if (props.layer.locked) return;
  void studio.updateLayerTracking(props.layer.id, { follow }, props.sceneId).catch(() => {});
}
</script>

<template>
  <details class="inspector-group tracking-group" :open="enabled || liveDiffers">
    <summary>
      <ChevronDown :size="12" />
      <span>Speaker tracking</span>
      <small>{{ enabled ? 'On' : liveDiffers ? 'Off · differs live' : 'Off' }}</small>
    </summary>

    <div class="tracking-toggle">
      <ScanFace :size="14" aria-hidden="true" />
      <div>
        <b>Follow speaker</b>
        <p>Keeps the speaker centred in this frame, even while the camera operator pans. With no one in view, it eases back to the focus under Crop &amp; frame.</p>
      </div>
      <button type="button" class="tracking-switch" role="switch" :aria-checked="enabled" aria-label="Follow speaker" :disabled="layer.locked || !!studio.saving" @click="toggle"><span /></button>
    </div>

    <template v-if="enabled">
      <div class="tracking-speed" role="group" aria-label="Follow speed">
        <button v-for="item in speeds" :key="item.id" type="button" :aria-pressed="speed === item.id" :title="item.hint" :disabled="layer.locked" @click="setSpeed(item.id)">{{ item.label }}</button>
      </div>
      <p class="tracking-status" :data-tone="statusTone" role="status">{{ status }}</p>
      <p v-if="!hasRoom" class="tracking-room">This frame already shows the whole camera picture, so there is no room to follow. Make the frame narrower or zoom in under Crop &amp; frame.</p>
    </template>
    <div v-if="liveDiffers" class="tracking-live" role="status">
      <p>{{ onProgram ? 'Program' : 'A pinned output' }} still has this layer's earlier tracking setting. Changes here apply live straight away.</p>
      <button type="button" :disabled="layer.locked || !!studio.saving" @click="applyLive">Apply live</button>
    </div>
  </details>
</template>

<style scoped>
.tracking-toggle { display: grid; grid-template-columns: auto minmax(0, 1fr) auto; gap: 10px; align-items: start; }
.tracking-toggle > svg { margin-top: 1px; color: var(--accent); }
.tracking-toggle b { display: block; font-size: 11px; font-weight: 500; color: var(--text-primary, #f4f4f5); }
.tracking-toggle p { margin: 3px 0 0; font-size: 9.5px; line-height: 1.55; color: #f4f4f580; }
.tracking-switch { width: 34px; height: 20px; flex-shrink: 0; padding: 2px; border: 1px solid var(--border-hair); border-radius: 12px; background: var(--surface-3, #2a2c31); }
.tracking-switch > span { display: block; width: 14px; height: 14px; border-radius: 50%; background: var(--text-muted); transition: transform .15s; }
.tracking-switch[aria-checked="true"] { background: var(--accent); border-color: var(--accent); }
.tracking-switch[aria-checked="true"] > span { background: var(--bg-base, #0b0c0e); transform: translateX(14px); }
.tracking-switch:disabled { opacity: .5; }
.tracking-speed { display: flex; gap: 3px; margin-top: 12px; padding: 3px; border-radius: 6px; background: var(--surface-0, #111215); border: 1px solid var(--border-hair); }
.tracking-speed button { flex: 1; min-height: 25px; padding: 4px 5px; border-radius: 4px; font-size: 10px; color: var(--text-muted); }
.tracking-speed button:hover { color: var(--text-primary); }
.tracking-speed button[aria-pressed="true"] { color: var(--accent); background: #ddfb7316; }
.tracking-status { margin: 10px 0 0; font-size: 9.5px; line-height: 1.55; color: #f4f4f580; }
.tracking-status[data-tone="following"] { color: var(--accent); }
.tracking-status[data-tone="error"] { color: #fca5a5; }
.tracking-live { display: flex; gap: 8px; align-items: center; margin: 10px 0 0; padding: 7px 9px; border-radius: 6px; background: #fbbf2412; }
.tracking-live p { flex: 1; margin: 0; color: #fcd34dcc; font-size: 9.5px; line-height: 1.55; }
.tracking-live button { flex-shrink: 0; min-height: 24px; padding: 3px 9px; border: 1px solid #fcd34d55; border-radius: 5px; color: #fcd34d; font-size: 10px; }
.tracking-live button:hover:not(:disabled) { background: #fcd34d1a; }
.tracking-live button:disabled { opacity: .5; }
.tracking-room { margin: 8px 0 0; padding: 7px 9px; border-radius: 6px; background: #fbbf2412; color: #fcd34dcc; font-size: 9.5px; line-height: 1.55; }
@media (prefers-reduced-motion: reduce) { .tracking-switch > span { transition: none; } }
</style>
