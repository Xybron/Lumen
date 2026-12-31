<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, provide, ref, watch } from 'vue';
import type { RemoteScene } from '../../../../shared/remote-control.js';
import BusPicture from '../components/BusPicture.vue';
import ListRegion from '../components/ListRegion.vue';
import SceneActions from '../components/SceneActions.vue';
import SceneTile from '../components/SceneTile.vue';
import WorkflowCard from '../components/WorkflowCard.vue';
import { PAINTER } from '../state/painter';
import { createPress } from '../state/press';
import { useScenes } from '../state/scenes';
import { createTilePainter } from '../state/tiles';
import { words } from '../words';

const { desk, scenes, program, preview, order, off, fading, take, pick } = useScenes(), { client, settings, locks, taps, view } = desk;
const list = ref<InstanceType<typeof ListRegion>>();
const onProgram = computed(() => scenes.value.find(scene => scene.id === program.value.sceneId) ?? null);
/** Very low pages have room for one picture: then the buttons carry the name of the scene. */
const low = computed(() => view.layout.value === 'side' && view.size.height < 280);
const painter = createTilePainter(client.pictures.tiles, () => scenes.value.map(scene => scene.id));
provide(PAINTER, painter);
watch(order, painter.changed, { flush: 'sync' });
onMounted(() => painter.start(list.value!.scroller!));
onBeforeUnmount(painter.stop);

const press = createPress(() => `${order.value} ${taps.value} ${taps.value && program.value.run}`), aim = computed(() => `${preview.value?.id} ${program.value.run}`);
function tap(scene: RemoteScene, event: MouseEvent) { if (press.counts(scene.id, event)) pick(scene); }
const slow = (id: string) => { const waiting = locks.waiting('scenes'); return waiting?.button === id && waiting.slow; };
</script>

<template>
  <section class="scenes" :class="{ low, flowing: client.sections.workflow }" :aria-label="words.scenes.list">
    <div class="buses">
      <BusPicture v-if="!low" bus="preview" :scene="preview" :name="preview?.name ?? ''" />
      <BusPicture bus="program" :scene="onProgram" :name="program.name" />
    </div>
    <ListRegion ref="list" area="scenes" :label="words.scenes.list">
      <ul v-if="scenes.length" class="tiles" :class="settings.tiles" data-tiles>
        <li v-for="(scene, index) in scenes" :key="scene.id"><SceneTile :scene="scene" :number="index + 1" :live="scene.id === program.sceneId" :preview="scene.id === preview?.id" :taps="taps === 'scenes'" :off="taps === 'scenes' && off" :slow="slow(scene.id)" @pointerdown="press.down(scene.id)" @pointercancel="press.cancel" @click="tap(scene, $event)" /></li>
      </ul>
      <p v-else class="list-empty"><b>{{ words.scenes.none.title }}</b>{{ words.scenes.none.text }}</p>
    </ListRegion>
    <WorkflowCard v-if="client.sections.workflow" :flow="client.sections.workflow" />
    <SceneActions :preview="preview" :off="off" :aim="aim" :fading="fading" @take="how => preview && take(how, preview)" />
  </section>
</template>
