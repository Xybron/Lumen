<script setup lang="ts">
import { inject, onBeforeUnmount, onMounted, ref } from 'vue';
import { PARK } from '../state/park';

// The Program video belongs to the connection and is made once. This is only its place on the
// page. It moves from place to place within one step, because a video that leaves the page stops.
const props = defineProps<{ video: HTMLVideoElement }>();
const slot = ref<HTMLElement>(), park = inject(PARK)!;
onMounted(() => slot.value!.append(props.video));
onBeforeUnmount(() => { if (props.video.parentNode === slot.value) park.value!.append(props.video); });
</script>

<template><div ref="slot" class="video-slot" aria-hidden="true" /></template>
