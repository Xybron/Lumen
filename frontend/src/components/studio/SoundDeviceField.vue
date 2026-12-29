<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { Notice } from '@/components/ui/notice';
import { betterSound, cameraSounds, soundName, soundOptions } from '@/lib/studio/input-sound';

/** Which microphone a source uses, always by its real name. */
const props = defineProps<{
  devices: MediaDeviceInfo[]; modelValue: string; disabled: boolean; missing: boolean;
  /** The selected camera, or '' for a source that is only a microphone. */
  camera: string;
  /** Lumen selected this microphone; the operator has not picked one. */
  automatic: boolean;
}>();
const emit = defineEmits<{ choose: [deviceId: string] }>();

const options = computed(() => soundOptions(props.devices));
const selected = computed(() => options.value.find(option => option.id === props.modelValue));
const camera = computed(() => props.camera ? props.devices.find(device => device.kind === 'videoinput' && device.deviceId === props.camera) : undefined);
const own = computed(() => cameraSounds(props.devices, props.camera).map(device => device.deviceId));
const groups = computed(() => {
  const inside = own.value.flatMap(id => options.value.filter(option => option.id === id)), others = options.value.filter(option => !own.value.includes(option.id));
  return inside.length && others.length ? [{ label: soundName(camera.value!.label), options: inside }, { label: 'Other inputs', options: others }] : [];
});
const better = computed(() => betterSound(props.devices, props.modelValue, props.camera));
const note = computed(() => better.value || !selected.value ? ''
  : selected.value.twin ? 'Another input has the same name. Check the level before you record.'
    : camera.value && props.automatic && !own.value.length ? 'This camera has no sound of its own, so this computer’s default microphone is selected.' : '');
// In a small window the reminder starts below the fold. Bring it into view once.
const field = ref<HTMLElement | null>(null);
watch(() => better.value?.deviceId || note.value, async reminder => {
  if (!reminder) return;
  await nextTick();
  field.value?.scrollIntoView({ block: 'nearest' });
}, { immediate: true });
const emptyLabel = computed(() => options.value.length ? 'Choose an audio device'
  : props.devices.some(device => device.kind === 'audioinput' && !device.deviceId) ? 'Allow access to see microphones' : 'No microphone found');
</script>

<template>
  <div ref="field" class="sound-device">
    <label class="studio-field">Audio device<select :value="modelValue" aria-label="Audio device" :disabled="disabled" @change="emit('choose', ($event.target as HTMLSelectElement).value)">
      <option v-if="!modelValue" value="" disabled>{{ emptyLabel }}</option>
      <option v-else-if="!selected" :value="modelValue" disabled>{{ missing ? 'Audio device disconnected' : 'Saved audio input' }}</option>
      <template v-if="groups.length"><optgroup v-for="group in groups" :key="group.label" :label="group.label"><option v-for="option in group.options" :key="option.id" :value="option.id">{{ option.name }}</option></optgroup></template>
      <template v-else><option v-for="option in options" :key="option.id" :value="option.id">{{ option.name }}</option></template>
    </select></label>
    <p v-if="note" class="sound-device-note" data-testid="sound-device-note" role="status">{{ note }}</p>
    <Notice v-if="better" tone="warning" class="sound-device-better" data-testid="sound-device-better" :message="`${soundName(better.label)} is connected but not used.`">
      <template #actions><button type="button" :disabled="disabled" @click="emit('choose', better.deviceId)">Use it</button></template>
    </Notice>
  </div>
</template>

<style scoped>
.sound-device { display: grid; gap: 10px; min-width: 0; scroll-margin-block: 16px; }
.sound-device-note { margin: 0; font-size: 11px; line-height: 1.55; color: var(--text-muted); }
</style>
