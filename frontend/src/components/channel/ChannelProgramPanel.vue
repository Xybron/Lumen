<script setup lang="ts">
import { computed } from 'vue';
import { Lock, RotateCcw } from 'lucide-vue-next';
import ChannelProgramButton from './ChannelProgramButton.vue';
import type { ChannelProgram } from '@/composables/useChannelProgram';
import { studioFadeDuration } from '@/composables/useStudioTransitions';
import type { Channel } from '@/types';
import '@/styles/channel-program.css';

// The Program block in a channel's cue panel: where the channel is on Program,
// the Send to Program control, and one Back after a send. It takes the same room
// in every state, so nothing around it moves.
const props = defineProps<{ channel: Channel; program: ChannelProgram }>();
const status = computed(() => props.program.live ? 'On Program' : props.program.inside ? `Inside ${props.program.inside}` : 'Not on Program');
</script>

<template>
  <section class="send-program-panel" aria-label="Program" data-testid="channel-program">
    <div class="send-program-panel-heading">
      <h2>Program</h2>
      <span class="send-program-tally" :class="{ 'is-on': program.visible }" role="status" :title="status"><span aria-hidden="true" /><b>{{ status }}</b></span>
    </div>
    <div v-if="program.canOperate" class="send-program-panel-row">
      <ChannelProgramButton :channel="channel" :program="program" size="large" />
      <button v-if="program.back" type="button" class="send-program-back" :disabled="program.busy" :aria-label="`Back to ${program.back.name}`" :title="`Take Program back to ${program.back.name}`" @click="program.goBack()"><RotateCcw :size="14" />Back</button>
    </div>
    <p v-else class="send-program-panel-row send-program-panel-lock"><Lock :size="13" />Only Studio operators can change Program.</p>
    <p v-if="program.canOperate" class="send-program-panel-caption">
      <template v-if="!program.live">{{ !program.target ? 'Makes' : program.inside ? 'Switches Program to' : 'Sends' }} <b>{{ program.sends }}</b> · Fade {{ studioFadeDuration() }} ms</template>
      <template v-else-if="program.back">Back returns to <b>{{ program.back.name }}</b></template>
      <template v-else>Showing <b>{{ program.sends }}</b></template>
    </p>
  </section>
</template>
