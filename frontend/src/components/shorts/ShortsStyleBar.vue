<script setup lang="ts">
import { computed, ref } from 'vue';
import { ChevronDown, Crosshair, ImagePlus } from 'lucide-vue-next';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import TemplateTile from './TemplateTile.vue';
import InfoTip from './InfoTip.vue';
import { CAPTION_HIGHLIGHTS, CAPTION_PRESETS, captionPreset } from '@/lib/clip-captions';
import { captionStyleFor, SHORT_LENGTHS, type ShortStyle } from '@/lib/clip-shorts';
import { captionFontStack } from '../../../../shared/caption-render.js';
import { clipsApi } from '@/lib/clips';

const props = defineProps<{ value: ShortStyle; uploading: boolean }>();
const emit = defineEmits<{ set: [patch: Partial<ShortStyle>]; logo: [file: File] }>();
const picker = ref<HTMLInputElement | null>(null);
const preset = computed(() => captionPreset(props.value.template));
const highlight = computed(() => props.value.highlight ?? preset.value.style.highlight);
const sample = computed(() => ({ fontFamily: captionFontStack(preset.value.style.font ?? 'inter'), fontWeight: preset.value.style.fontWeight, fontStyle: preset.value.style.font === 'serif' ? 'italic' : 'normal', color: highlight.value }));
function toggleLogo() { if (props.value.logo || props.value.logoAsset) emit('set', { logo: !props.value.logo }); else picker.value?.click(); }
function picked(event: Event) { const file = (event.target as HTMLInputElement).files?.[0]; (event.target as HTMLInputElement).value = ''; if (file) emit('logo', file); }
</script>

<template>
  <div class="shorts-style" role="group" aria-label="Every short">
    <span class="shorts-style-label">Every short</span>
    <Popover>
      <PopoverTrigger as-child>
        <button type="button" class="shorts-chip shorts-template" aria-label="Caption style"><span class="shorts-template-sample" :style="sample">Aa</span>{{ preset.label }}<ChevronDown :size="12" /></button>
      </PopoverTrigger>
      <PopoverContent align="start" class="shorts-templates">
        <div class="shorts-template-grid">
          <button v-for="item in CAPTION_PRESETS" :key="item.id" type="button" :aria-pressed="item.id === value.template" @click="emit('set', { template: item.id })">
            <TemplateTile :caption-style="captionStyleFor({ template: item.id, highlight: value.highlight }, '9:16')" /><span>{{ item.label }}</span>
          </button>
        </div>
        <div class="shorts-swatches" role="group" aria-label="Highlight colour">
          <button type="button" class="shorts-swatch shorts-swatch-auto" data-selection-swatch :aria-pressed="!value.highlight" aria-label="The style's own colour" title="The style's own colour" @click="emit('set', { highlight: null })" />
          <button v-for="swatch in CAPTION_HIGHLIGHTS" :key="swatch.id" type="button" class="shorts-swatch" data-selection-swatch :style="{ background: swatch.value }" :aria-pressed="value.highlight === swatch.value" :aria-label="`Highlight ${swatch.id}`" @click="emit('set', { highlight: swatch.value })" />
        </div>
      </PopoverContent>
    </Popover>
    <button type="button" class="shorts-chip shorts-switch" :aria-pressed="value.hook" @click="emit('set', { hook: !value.hook })"><i aria-hidden="true" />Hook title</button>
    <span class="shorts-logo">
      <button type="button" class="shorts-chip shorts-switch" :aria-pressed="value.logo" :disabled="uploading" @click="toggleLogo"><i aria-hidden="true" />Logo</button>
      <button v-if="value.logoAsset" type="button" class="shorts-logo-change" aria-label="Change logo" title="Change logo" :disabled="uploading" @click="picker?.click()"><img :src="clipsApi.asset(value.logoAsset.id)" alt="" /></button>
      <button v-else-if="uploading" type="button" class="shorts-logo-change" disabled aria-label="Adding logo"><ImagePlus :size="13" /></button>
      <input ref="picker" type="file" accept="image/png,image/jpeg,image/webp" hidden @change="picked" />
    </span>
    <div class="shorts-chip shorts-lengths" role="group" aria-label="Longest short">
      <span>Up to</span>
      <button v-for="length in SHORT_LENGTHS" :key="length" type="button" :aria-pressed="value.maxSeconds === length" @click="emit('set', { maxSeconds: length })">{{ length }}s</button>
    </div>
    <span class="shorts-chip shorts-framing"><Crosshair :size="14" aria-hidden="true" />Auto framing<InfoTip label="About auto framing" text="Keeps the preacher in the middle of every vertical short, even when they walk." /></span>
  </div>
</template>
