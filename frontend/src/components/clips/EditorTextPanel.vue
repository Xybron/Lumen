<script setup lang="ts">
import { onMounted } from 'vue';
import { TEXT_STYLES, type TextStyleId } from '@/lib/clip-editor';
import { loadCaptionFonts } from '@/lib/caption-fonts';
import { captionFontStack } from '../../../../shared/caption-render.js';

defineProps<{ disabled: boolean }>();
const emit = defineEmits<{ add: [style: TextStyleId] }>();
const sample = (style: (typeof TEXT_STYLES)[number]) => ({ fontFamily: captionFontStack(style.look.font), fontWeight: style.look.fontWeight, fontStyle: style.look.font === 'serif' ? 'italic' : 'normal', color: style.look.color, textAlign: style.look.align, background: style.look.background.endsWith('00') ? 'transparent' : style.look.background });
onMounted(() => { void loadCaptionFonts(); });
</script>

<template>
  <div class="nle-bin-scroll nle-text-panel">
    <button v-for="style in TEXT_STYLES" :key="style.id" type="button" class="nle-text-tile" :data-style="style.id" :aria-label="`Add ${style.label}`" :disabled="disabled" @click="emit('add', style.id)">
      <span class="nle-text-sample" :style="{ justifyContent: style.look.align === 'center' ? 'center' : 'flex-start' }"><span :style="sample(style)">{{ style.text }}</span></span>
      <small>{{ style.label }}</small>
    </button>
  </div>
</template>
