<script setup lang="ts">
import { Info } from 'lucide-vue-next';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';

// The ⓘ that explains a control only to those who ask.
defineProps<{ label: string; text: string }>();
</script>

<template>
  <TooltipProvider :delay-duration="200">
    <Tooltip>
      <TooltipTrigger as-child>
        <button type="button" class="info-tip" :aria-label="label"><Info :size="14" :stroke-width="1.6" /></button>
      </TooltipTrigger>
      <TooltipContent side="bottom" class="max-w-[260px] leading-[17px]">{{ text }}</TooltipContent>
    </Tooltip>
  </TooltipProvider>
</template>

<style scoped>
.info-tip { display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: #8a8e96; cursor: help; }
.info-tip:hover, .info-tip:focus-visible { color: var(--text-primary); }
</style>
