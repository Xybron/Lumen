<script setup lang="ts">
import { inject, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { PAINTER } from '../state/painter';

/** One scene, cut out of the picture with all of them. `painted` once its first picture is there. */
const props = defineProps<{ id: string }>();
const painted = defineModel<boolean>('painted', { required: true }), canvas = ref<HTMLCanvasElement>(), painter = inject(PAINTER)!;
const add = () => { painted.value = false; painter.add(canvas.value!, props.id, () => { painted.value = true; }); };
onMounted(add);
watch(() => props.id, add);
onBeforeUnmount(() => painter.remove(canvas.value!));
</script>

<template><canvas ref="canvas" width="320" height="180" aria-hidden="true" /></template>
