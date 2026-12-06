<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import StudioPropertyInput from './StudioPropertyInput.vue';
const props = defineProps<{ value: string; identity: string; pending?: boolean }>();
const emit = defineEmits<{ commit: [value: string, identity: string] }>();
const hue = ref(0), saturation = ref(0), brightness = ref(100), dragging = ref(false);
function read(value: string) {
  const rgb = [1, 3, 5].map(i => parseInt(value.slice(i, i + 2), 16) / 255);
  const [r, g, b] = rgb, max = Math.max(...rgb), min = Math.min(...rgb), delta = max - min;
  if (delta) hue.value = ((max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4) * 60 + 360) % 360;
  saturation.value = max ? delta / max * 100 : 0; brightness.value = max * 100;
}
watch(() => props.value, value => { if (!dragging.value && !props.pending) read(value); }, { immediate: true });
watch(() => props.pending, pending => { if (!pending && !dragging.value) read(props.value); });
const color = computed(() => {
  const s = saturation.value / 100, v = brightness.value / 100, c = v * s, x = c * (1 - Math.abs(hue.value / 60 % 2 - 1)), m = v - c;
  const rgb = hue.value < 60 ? [c, x, 0] : hue.value < 120 ? [x, c, 0] : hue.value < 180 ? [0, c, x] : hue.value < 240 ? [0, x, c] : hue.value < 300 ? [x, 0, c] : [c, 0, x];
  return '#' + rgb.map(value => Math.round((value + m) * 255).toString(16).padStart(2, '0')).join('');
});
function save() { emit('commit', color.value, props.identity); }
function point(event: PointerEvent) {
  const target = event.currentTarget as HTMLElement, rect = target.getBoundingClientRect();
  saturation.value = Math.max(0, Math.min(100, (event.clientX - rect.left) / rect.width * 100));
  brightness.value = Math.max(0, Math.min(100, 100 - (event.clientY - rect.top) / rect.height * 100)); save();
}
function start(event: PointerEvent) { if (event.button !== 0) return; dragging.value = true; (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId); point(event); }
function key(event: KeyboardEvent) {
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
  event.preventDefault(); const step = event.shiftKey ? 10 : 1;
  saturation.value = Math.max(0, Math.min(100, saturation.value + (event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0)));
  brightness.value = Math.max(0, Math.min(100, brightness.value + (event.key === 'ArrowDown' ? -step : event.key === 'ArrowUp' ? step : 0))); save();
}
function hex(value: string, identity: string) { const next = value.startsWith('#') ? value : '#' + value; if (/^#[0-9a-f]{6}$/i.test(next)) { read(next); emit('commit', next, identity); } }
</script>
<template>
  <div class="studio-color-picker">
    <div class="color-plane" role="slider" tabindex="0" aria-label="Color saturation and brightness" aria-valuemin="0" aria-valuemax="100" :aria-valuenow="Math.round(saturation)" :aria-valuetext="`Saturation ${Math.round(saturation)}%, brightness ${Math.round(brightness)}%`" :style="{ backgroundColor: `hsl(${hue} 100% 50%)` }" @pointerdown.prevent="start" @pointermove="dragging && point($event)" @pointerup="dragging=false" @pointercancel="dragging=false" @lostpointercapture="dragging=false" @keydown="key"><span :style="{ left: saturation+'%', top: 100-brightness+'%', background: color }" /></div>
    <input class="hue" aria-label="Hue" type="range" min="0" max="359" :value="hue" @input="hue=Number(($event.target as HTMLInputElement).value);save()" />
    <label class="hex-row"><span class="color-chip" :style="{background:color}" /><span>Hex</span><StudioPropertyInput aria-label="Hex color" :value="value.slice(0,7).toUpperCase()" :identity="identity" :pending="pending" maxlength="7" trim @commit="hex" /></label>
    <div class="color-swatches" aria-label="Color palette"><button v-for="swatch in ['#ffffff','#d8dbe2','#15171c','#c5a0ff','#e3ff73','#ed8c7b','#93bddd']" :key="swatch" type="button" :aria-label="`Use ${swatch}`" :style="{background:swatch}" @click="hex(swatch,identity)" /></div>
  </div>
</template>
<style scoped>
.studio-color-picker{display:grid;gap:12px;min-width:0}.color-plane{height:145px;border-radius:8px;position:relative;touch-action:none;cursor:crosshair;background-image:linear-gradient(to top,#000,transparent),linear-gradient(to right,#fff,transparent);outline-offset:4px}.color-plane>span{position:absolute;width:12px;height:12px;border:2px solid white;border-radius:50%;transform:translate(-50%,-50%);box-shadow:0 0 0 1px #0005;pointer-events:none}.hue{appearance:none;height:8px;border:0;padding:0;border-radius:8px;width:100%;background:linear-gradient(to right,red,#ff0,#0f0,#0ff,#00f,#f0f,red)}.hue::-webkit-slider-thumb{appearance:none;width:14px;height:14px;border:2px solid #fff;border-radius:50%;background:transparent;box-shadow:0 0 3px #000}.hex-row{display:flex;align-items:center;gap:9px;font-size:11px;color:var(--text-muted)}.color-chip{width:24px;height:24px;border:1px solid #ffffff25;border-radius:4px;flex:none}.hex-row :deep(input){min-width:0;width:100%;background:var(--surface-2);border:1px solid var(--border-hair);padding:7px 9px;border-radius:5px;color:var(--text-primary);font:11px ui-monospace,monospace}.color-swatches{display:flex;justify-content:space-between;gap:8px}.color-swatches button{width:24px;height:24px;border:1px solid #ffffff25;border-radius:50%}
</style>
