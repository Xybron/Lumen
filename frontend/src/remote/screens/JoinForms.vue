<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { Mail, MailCheck, UserRound } from 'lucide-vue-next';
import { REMOTE_LIMITS } from '../../../../shared/remote-control.js';
import JoinField from '../components/JoinField.vue';
import StatePage from '../components/StatePage.vue';
import { useClock } from '../state/clock';
import type { RemoteClient } from '../types';
import { words } from '../words';

/** The three things a person may be asked: a name, an email address, and the code that was sent to it. */
const props = defineProps<{ client: RemoteClient }>();
const name = defineModel<string>('name', { required: true }), address = defineModel<string>('address', { required: true });
const code = ref(''), other = ref(false), now = useClock(), stage = computed(() => props.client.stage);
const wait = computed(() => stage.value.at === 'code' ? Math.ceil((stage.value.resendAt - now.value) / 1000) : 0);
const problem = computed(() => stage.value.at === 'email' && stage.value.problem ? words.email.problem : stage.value.at === 'code' && stage.value.problem ? stage.value.problem === 'code' ? words.code.wrong : words.code.expired : '');
// A code that was refused is typed again from the start.
watch(stage, (next, before) => { if (next.at === 'code' && next.problem && !next.busy && (before.at !== 'code' || before.busy)) code.value = ''; if (next.at === 'code' && before.at !== 'code') other.value = false; });
function send() { other.value = false; code.value = ''; props.client.email(name.value.trim(), address.value.trim()); }
function check() { if (/^\d{6}$/.test(code.value) && stage.value.at === 'code' && !stage.value.busy) props.client.code(code.value); }
function type(value: string) { const digits = value.replace(/\D/g, '').slice(0, 6), full = digits.length === 6 && digits !== code.value; code.value = digits; if (full) check(); }
</script>

<template>
  <StatePage v-if="stage.at === 'name'" :icon="UserRound" :title="words.name.title" :text="words.name.text">
    <form @submit.prevent="name.trim() && client.join(name.trim())">
      <JoinField v-model="name" :label="words.name.label" name="name" autocomplete="given-name" enterkeyhint="go" :maxlength="REMOTE_LIMITS.name" />
      <button class="btn main" :disabled="stage.busy || !name.trim()">{{ words.name.button }}</button>
    </form>
  </StatePage>
  <StatePage v-else-if="stage.at === 'email' || other" :icon="Mail" :title="words.email.title" :text="words.email.text">
    <form novalidate @submit.prevent="name.trim() && address.trim() && send()">
      <JoinField v-model="name" :label="words.name.label" name="name" autocomplete="given-name" enterkeyhint="next" :maxlength="REMOTE_LIMITS.name" />
      <JoinField v-model="address" :label="words.email.label" type="email" name="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" enterkeyhint="send" maxlength="254" :problem="problem" />
      <button class="btn main" :disabled="stage.at === 'email' && stage.busy || !name.trim() || !address.trim()">{{ words.email.button }}</button>
      <button v-if="other" type="button" class="btn quiet" @click="other = false">{{ words.back }}</button>
    </form>
  </StatePage>
  <StatePage v-else-if="stage.at === 'code'" :icon="MailCheck" :title="words.code.title" :text="words.code.text">
    <p class="state-address" dir="auto">{{ stage.address }}</p>
    <form @submit.prevent="check">
      <JoinField :model-value="code" class="code" :label="words.code.label" name="code" inputmode="numeric" autocomplete="one-time-code" enterkeyhint="go" :problem="problem" @update:model-value="type" />
      <button class="btn main" :disabled="stage.busy || code.length < 6">{{ words.code.button }}</button>
      <button type="button" class="btn" aria-live="off" :disabled="wait > 0" @click="client.resend()">{{ wait > 0 ? words.soon(words.code.another, wait) : words.code.another }}</button>
      <button type="button" class="btn quiet" @click="address = stage.address; other = true">{{ words.code.address }}</button>
      <button type="button" class="btn quiet" @click="client.askComputer()">{{ words.code.ask }}</button>
    </form>
  </StatePage>
</template>
