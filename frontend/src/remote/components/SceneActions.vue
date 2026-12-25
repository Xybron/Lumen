<script setup lang="ts">
import type { RemoteScene } from '../../../../shared/remote-control.js';
import { useDesk } from '../state/desk';
import { words } from '../words';
import LiveButton from './LiveButton.vue';
import SegmentedChoice from './SegmentedChoice.vue';

/** Cut and Fade, or what replaces them while every tap goes live. `aim` changes when a press would mean something else. */
defineProps<{ preview: RemoteScene | null; off: boolean; aim: string; fading: number }>();
const emit = defineEmits<{ take: [how: 'cut' | 'fade'] }>();
const { settings, taps, how, view } = useDesk(), say = words.scenes;
const hows = [{ id: 'cut' as const, label: say.cut }, { id: 'fade' as const, label: say.fade }];
</script>

<template>
  <div v-if="taps === 'scenes'" class="actions taps-live">
    <b>{{ say.tapsLive }}</b>
    <SegmentedChoice v-model="how" :label="say.how" :items="hows" />
    <button type="button" class="btn" @click="taps = null">{{ say.stop }}</button>
  </div>
  <div v-else class="actions" :class="{ named: view.layout.value === 'side' }">
    <p class="actions-ready"><template v-if="preview">{{ say.ready }} <b dir="auto">{{ preview.name }}</b></template><template v-else>{{ say.notReady }}</template></p>
    <LiveButton group="scenes" button="cut" :aim="aim" :off="off || !preview || !!fading" :label="preview ? say.cutTo(preview.name) : say.cut" @go="emit('take', 'cut')">{{ say.cut }}<span v-if="preview" class="to-name" dir="auto">{{ say.to }} {{ preview.name }}</span></LiveButton>
    <LiveButton group="scenes" button="fade" main :aim="aim" :off="off || !preview || !!fading" :label="preview ? say.fadeTo(preview.name, settings.fade) : say.fade" @go="emit('take', 'fade')">{{ say.fade }}<small>{{ say.seconds(settings.fade) }}</small><i v-if="fading" class="fading" :style="{ animationDuration: `${fading}ms` }" /></LiveButton>
  </div>
</template>
