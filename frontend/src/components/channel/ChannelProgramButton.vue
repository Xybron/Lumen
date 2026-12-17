<script setup lang="ts">
import { computed } from 'vue';
import { ArrowUpRight, Check, ChevronDown, LoaderCircle } from 'lucide-vue-next';
import { DropdownMenu, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import ChannelProgramMenu from './ChannelProgramMenu.vue';
import { useChannelProgram, useChannelProgramShortcut, type ChannelProgram } from '@/composables/useChannelProgram';
import type { Channel } from '@/types';
import '@/styles/channel-program.css';

// Send to Program for a channel page: the main part sends the linked scene;
// the arrow lists other scenes, changes the link and opens Studio. Every
// size shows its shortcut, so each channel page teaches the same keys.
const props = withDefaults(defineProps<{ channel: Channel; program?: ChannelProgram; size?: 'compact' | 'large'; shortcut?: boolean }>(),
  { size: 'compact', shortcut: true });
const program = props.program ?? useChannelProgram(() => props.channel);
useChannelProgramShortcut(() => { void program.send(); }, () => props.shortcut && program.canOperate);
const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform);
const label = computed(() => program.starting ? 'Starting engine…' : program.busy ? 'Sending…' : program.live ? 'On Program' : 'Send to Program');
const keys = computed(() => props.shortcut ? ` — ${mac ? '⌘' : 'Ctrl'} + Shift + Enter` : '');
const title = computed(() => program.live ? `${program.sends} is on Program`
  : program.inside ? `${props.channel.name} is inside ${program.inside}. Switch Program to ${program.sends}${keys.value}`
  : `Show ${program.sends} on Program${keys.value}`);
</script>

<template>
  <div v-if="program.canOperate" class="send-program-split" :class="[`is-${size}`, { 'is-live': program.live, 'is-inside': !!program.inside }]">
    <button type="button" class="send-program-split-main" :class="{ 'is-live': program.live }" data-testid="channel-send-to-program" :aria-pressed="program.live"
      :disabled="program.busy || program.live" :aria-keyshortcuts="shortcut ? 'Meta+Shift+Enter Control+Shift+Enter' : undefined" :title="title" @click="program.send()">
      <LoaderCircle v-if="program.busy" :size="14" class="animate-spin" /><Check v-else-if="program.live" :size="14" /><ArrowUpRight v-else :size="14" class="send-program-split-icon" />
      <span>{{ label }}</span>
      <kbd v-if="shortcut && !program.live && !program.busy" aria-hidden="true">{{ mac ? '⌘⇧↵' : 'Ctrl⇧↵' }}</kbd>
    </button>
    <DropdownMenu>
      <DropdownMenuTrigger as-child>
        <button type="button" class="send-program-split-more" :aria-label="`Choose the scene ${channel.name} sends to Program`" title="Scenes for Send to Program"><ChevronDown :size="14" /></button>
      </DropdownMenuTrigger>
      <ChannelProgramMenu :program="program" />
    </DropdownMenu>
  </div>
</template>
