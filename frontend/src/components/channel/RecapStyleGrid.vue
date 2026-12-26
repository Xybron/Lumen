<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Check } from 'lucide-vue-next';
import { CREATIVE_GROUPS, CREATIVE_STYLES, creativeBackground, creativeStyle, type CreativeStyle } from '../../../../shared/creative-styles.js';
import { creativeCover, type CreativeLook } from '@/lib/creative-sample';

// Every style works for the Social set, the image carousel and the study PDF.
const props = defineProps<{ design: CreativeLook }>();
const emit = defineEmits<{ choose: [look: CreativeLook] }>();
const style = computed(() => creativeStyle(props.design.theme)), background = computed(() => creativeBackground(props.design));
const group = ref(style.value.group), shown = computed(() => CREATIVE_STYLES.filter(item => item.group === group.value));
watch(style, value => { group.value = value.group; });
// Going back to a style brings back the background tried on it here.
const tried = ref<Record<string, string>>({});
const lookOf = (item: CreativeStyle) => item === style.value ? background.value.id : tried.value[item.id] ?? item.backgrounds[0].id;
function choose(item: CreativeStyle, id: string) {
  if (item === style.value && id === background.value.id) return;
  tried.value = { ...tried.value, [style.value.id]: background.value.id, [item.id]: id };
  emit('choose', { theme: item.id, background: id });
}
</script>

<template>
  <fieldset class="recap-control-group">
    <legend>Style</legend>
    <div class="recap-segment recap-style-groups" role="group" aria-label="Style group">
      <button v-for="name in CREATIVE_GROUPS" :key="name" type="button" :aria-pressed="group === name" @click="group = name">{{ name }}</button>
    </div>
    <div class="recap-themes">
      <button v-for="item in shown" :key="item.id" type="button" :aria-label="item.name" :aria-pressed="item === style" data-selection-swatch @click="choose(item, lookOf(item))">
        <span class="recap-cover" :style="{ background: item.backgrounds[0].swatch }"><img :src="creativeCover(item.id, lookOf(item))" alt="" width="288" height="360" decoding="async" draggable="false" /></span>
        <strong>{{ item.name }}<Check :size="13" class="recap-style-check" :class="{ 'is-selected': item === style }" aria-hidden="true" /></strong>
      </button>
    </div>
  </fieldset>
  <fieldset class="recap-control-group">
    <legend>Background <small>{{ background.name }}</small></legend>
    <div class="recap-backgrounds" role="group" :aria-label="`${style.name} backgrounds`">
      <button v-for="item in style.backgrounds" :key="`${style.id}-${item.id}`" type="button" :aria-label="item.name" :title="item.name" :aria-pressed="item === background" data-selection-swatch @click="choose(style, item.id)">
        <span class="recap-cover" :style="{ background: item.swatch }"><img :src="creativeCover(style.id, item.id)" alt="" width="288" height="360" decoding="async" draggable="false" /></span>
      </button>
    </div>
  </fieldset>
</template>
