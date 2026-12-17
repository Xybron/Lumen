<script setup lang="ts">
import { computed } from 'vue';
import { Lock, RotateCcw, TriangleAlert } from 'lucide-vue-next';
import ChannelProgramButton from './ChannelProgramButton.vue';
import { useChannelProgram } from '@/composables/useChannelProgram';
import { studioFadeDuration } from '@/composables/useStudioTransitions';
import type { Channel } from '@/types';
import '@/styles/channel-program.css';

// The Program block in a channel's cue panel: where the channel is on
// Program, the Send to Program control, and one Back after a send.
const props = defineProps<{ channel: Channel; empty?: boolean; emptyHint?: string }>();
const program = useChannelProgram(() => props.channel);
const status = computed(() => program.live ? 'On Program' : program.inside ? `Inside ${program.inside}` : 'Not on Program');
</script>

<template>
  <section class="send-program-panel" aria-label="Program" data-testid="channel-program">
    <div class="send-program-panel-heading">
      <h2>Program</h2>
      <span class="send-program-tally" :class="{ 'is-on': program.visible }" role="status"><span aria-hidden="true" />{{ status }}</span>
    </div>
    <ChannelProgramButton :channel="channel" :program="program" size="large" />
    <p v-if="program.canOperate && !program.live" class="send-program-panel-caption">
      <template v-if="!program.target">Makes <b>{{ program.sends }}</b></template>
      <template v-else-if="program.inside">Switches Program to <b>{{ program.sends }}</b></template>
      <template v-else>Sends <b>{{ program.sends }}</b></template>
      · Fade {{ studioFadeDuration() }} ms
    </p>
    <button v-if="program.back" type="button" class="send-program-back" :disabled="program.busy" @click="program.goBack()"><RotateCcw :size="13" />Back to {{ program.back.name }}</button>
    <p v-if="!program.canOperate" class="send-program-panel-lock"><Lock :size="13" />Only Studio operators can change Program.</p>
    <p v-if="empty && program.canOperate" class="send-program-panel-warning"><TriangleAlert :size="13" />{{ emptyHint ?? 'Nothing is live on this channel yet. Program shows the scene’s background until you send something live.' }}</p>
  </section>
</template>
