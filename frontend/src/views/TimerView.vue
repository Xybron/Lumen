<script setup lang="ts">
import ChannelRail from '@/components/channel/ChannelRail.vue';
import { computed, nextTick, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useResizeObserver } from '@vueuse/core';
import { Plus, Minus, Play, Pause, MoreHorizontal, RotateCcw, SlidersHorizontal, Clapperboard, ArrowUpRight, X, Check, Repeat2, ChevronDown, ChevronRight, ExternalLink, CalendarClock, AlarmClockCheck, Info, Globe2, Pencil } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator } from '@/components/ui/dropdown-menu';
import { useContentStore } from '@/stores/content';
import { useIdentityStore } from '@/stores/identity';
import { usePresenceStore } from '@/stores/presence';
import { useStudioStore } from '@/stores/studio';
import { useTimers } from '@/lib/timer-client';
import { timerFont, withTimerFont } from '@/lib/timer-render';
import { defaultTimerConfig, defaultTimerSchedule, timerAfter, timerText, timerScheduledStart, withTimerAfter } from '../../../shared/timers.js';
import type { TimerCommand, TimerConfig } from '../../../shared/timers';
import type { Background, Channel } from '@/types';
import BackgroundPresetPicker from '@/components/appearance/BackgroundPresetPicker.vue';
import FontPicker from '@/components/text/FontPicker.vue';
import TimerFace from '@/components/timer/TimerFace.vue';
import TimerTypePicker from '@/components/timer/TimerTypePicker.vue';
import TimerScheduleEditor from '@/components/timer/TimerScheduleEditor.vue';
import TimerScheduleCue from '@/components/timer/TimerScheduleCue.vue';
import TimerAfterSettings from '@/components/timer/TimerAfterSettings.vue';
import TimerEndCue from '@/components/timer/TimerEndCue.vue';
import ChannelProgramButton from '@/components/channel/ChannelProgramButton.vue';
import { shortId } from '@/lib/ids';
import { openProjection } from '@/lib/tauri';
import { closestWeight, fontById, WEIGHT_NAMES } from '../../../shared/fonts.js';
import { useConfirmation } from '@/composables/useConfirmation';
import { navigateWorkspace } from '@/composables/useWorkspaceDock';
import '@/styles/timers.css';

const props = defineProps<{ channel: Channel }>();
const content = useContentStore(), identity = useIdentityStore(), presence = usePresenceStore(), studio = useStudioStore();
const timers = useTimers(), router = useRouter(), { confirmAction } = useConfirmation();
const editTrigger = ref<HTMLButtonElement | null>(null);
/** The height of all but the picture, which gets what is left: however long a line is, the foot of the page stays clear of the dock. */
const stage = ref<HTMLElement | null>(null), picture = ref<HTMLElement | null>(null), rest = ref(168);
useResizeObserver(stage, () => { if (stage.value && picture.value) rest.value = stage.value.offsetHeight - picture.value.offsetHeight; });
type SettingsTab = 'timing' | 'schedule' | 'appearance';
const editing = ref(false), tab = ref<SettingsTab>('timing'), detail = ref('');
const draft = ref<TimerConfig>(defaultTimerConfig()), name = ref(''), busy = ref(false), saveError = ref(false);
const timer = computed(() => timers.snapshot.value?.timers.find(timer => timer.channelId === props.channel.id));
const canEdit = computed(() => identity.can(props.channel.id, 'author') && !presence.controlledByOther(props.channel.id));
const canStudio = computed(() => canEdit.value && identity.can('*', 'author'));
const fixed = computed(() => ['date', 'clock'].includes(draft.value.mode));
const settingsTabs = computed<SettingsTab[]>(() => fixed.value ? ['timing', 'appearance'] : ['timing', 'schedule', 'appearance']);
watch(fixed, value => { if (value && tab.value === 'schedule') tab.value = 'timing'; });
const scheduleInvalid = ref(false);
const schedule = computed({ get: () => draft.value.schedule ?? defaultTimerSchedule(), set: value => { draft.value.schedule = value; } });
const scheduled = computed(() => !fixed.value && schedule.value.mode !== 'manual');
const armed = computed(() => timer.value?.runtime.schedule?.status === 'armed');
const readyToArm = computed(() => scheduled.value && !armed.value && !timer.value?.runtime.running && (!timer.value?.runtime.started || timer.value?.runtime.finished));
const scheduledStart = computed(() => !readyToArm.value && timer.value?.runtime.schedule && ['armed', 'started', 'missed'].includes(timer.value.runtime.schedule.status)
  ? timer.value.runtime.schedule.startAt : timerScheduledStart(draft.value, timers.now.value));
const scheduleError = computed(() => schedule.value.mode === 'at' && scheduleInvalid.value ? 'Choose a valid date and time.' : readyToArm.value && (scheduledStart.value === null || !Number.isFinite(scheduledStart.value) || scheduledStart.value <= timers.now.value)
  ? 'Choose a future start. For Finish at, allow enough time for the full countdown.' : '');
function scheduleTime(at: number | null) { return at === null || !Number.isFinite(at) ? 'Choose a time' : new Intl.DateTimeFormat(undefined, { timeZone: schedule.value.timeZone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(at); }
const scheduleStartLabel = computed(() => schedule.value.mode === 'delay' && readyToArm.value ? `In ${Math.floor(schedule.value.delayMs / 60000)}m ${schedule.value.delayMs % 60000 / 1000}s` : scheduleTime(scheduledStart.value));
const scheduleFinish = computed(() => scheduledStart.value === null ? null : scheduledStart.value + draft.value.durationMs);
const cueStarts = computed(() => draft.value.mode === 'elapsed' || schedule.value.anchor === 'finish');
const scheduleStatus = computed(() => armed.value ? `Armed · Starts ${scheduleStartLabel.value}` : timer.value?.runtime.schedule?.status === 'missed' ? 'Missed start · Review schedule' : scheduleError.value ? 'Schedule needs a future time' : timer.value?.runtime.running ? 'Running · View schedule' : readyToArm.value ? 'Not armed · Schedule in settings' : `${runtimeLabel.value} · View schedule`);
const background = computed<Background>(() => draft.value.backgroundGradient
  ? { kind: 'gradient', color: draft.value.background, gradient: draft.value.backgroundGradient }
  : { kind: 'color', color: draft.value.background });
const runtimeLabel = computed(() => !timer.value ? 'Opening timer…' : armed.value ? 'Scheduled' : fixed.value ? draft.value.mode === 'date' ? 'Fixed target' : 'Local time' : timer.value.runtime.running ? 'Running' : timer.value.runtime.finished ? 'Ended' : (timer.value.runtime.started ?? timer.value.runtime.valueMs !== (draft.value.mode === 'elapsed' ? 0 : draft.value.durationMs)) ? 'Paused' : 'Ready');
function durationLabel(ms: number) { const minutes = Math.floor(ms / 60000), seconds = Math.floor(ms % 60000 / 1000); return minutes && seconds ? `${minutes} min ${seconds} sec` : minutes ? `${minutes} minute${minutes === 1 ? '' : 's'}` : `${seconds} second${seconds === 1 ? '' : 's'}`; }
const title = computed(() => draft.value.mode === 'countdown' ? `${durationLabel(draft.value.durationMs)} · Countdown` : draft.value.mode === 'elapsed' ? 'Elapsed time' : draft.value.mode === 'clock' ? `Clock · ${draft.value.timeZone.replaceAll('_', ' ')}` : new Date(draft.value.targetAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }));
const minutes = computed({ get: () => Math.floor(draft.value.durationMs / 60000), set: value => { draft.value.durationMs = Math.min(2678400000, Math.max(1000, Math.min(44640, Number(value) || 0) * 60000 + draft.value.durationMs % 60000)); } });
const seconds = computed({ get: () => Math.floor(draft.value.durationMs % 60000 / 1000), set: value => { draft.value.durationMs = Math.min(2678400000, Math.max(1000, Math.floor(draft.value.durationMs / 60000) * 60000 + Math.max(0, Math.min(59, Number(value) || 0)) * 1000)); } });
const targetDate = computed({ get: () => { const date = new Date(draft.value.targetAt); return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }, set: value => { const date = new Date(value); if (Number.isFinite(date.getTime())) draft.value.targetAt = date.toISOString(); } });
const stationZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const zones = [...new Set([stationZone, 'UTC', 'Africa/Accra', 'Africa/Lagos', 'Africa/Johannesburg', 'Europe/London', 'America/New_York', 'America/Los_Angeles', 'Asia/Dubai', 'Asia/Singapore', 'Australia/Sydney'])];
let saves = 0;
function adopt(channel: Channel) { draft.value = JSON.parse(JSON.stringify(channel.timer ?? defaultTimerConfig())); draft.value.schedule ??= defaultTimerSchedule(); name.value = channel.name; }
// The answer to one change must not take back the next one, or what is being typed.
watch(() => props.channel, (channel, before) => { if (!saves || channel.id !== before?.id) adopt(channel); }, { immediate: true });
watch(() => props.channel.id, () => { detail.value = ''; saveError.value = false; scheduleInvalid.value = false; });
void studio.ensureLoaded();
async function save() {
  if (!canEdit.value) return;
  if (draft.value.mode === 'date' && draft.value.atZero === 'overtime') draft.value.atZero = 'hold';
  const id = props.channel.id, sent = JSON.stringify(draft.value), value = JSON.parse(sent) as TimerConfig;
  saves++;
  const ok = await content.save(document => { const channel = document.channels.find(channel => channel.id === id); if (channel) channel.timer = value; });
  await nextTick();
  if (!--saves && (!ok || JSON.stringify(draft.value) === sent)) adopt(props.channel);
  saveError.value = !ok; if (ok) await timers.refresh();
}
async function changeMode() {
  if (['clock', 'elapsed'].includes(draft.value.mode) && timerAfter(draft.value).enabled) switchActions(false);
  if (fixed.value) schedule.value = { ...schedule.value, mode: 'manual' };
  if (draft.value.mode === 'elapsed') schedule.value = { ...schedule.value, anchor: 'start' };
  await save();
}
/** A font that is only being looked at shows in the picture and is not saved. */
const tried = ref<Partial<TimerConfig>>({}), pictured = computed(() => ({ ...draft.value, ...tried.value }));
const font = computed(() => timerFont(draft.value)), weights = computed(() => fontById(font.value)?.weights ?? [400]);
function pickFont(id: string) { draft.value = withTimerFont(draft.value, id); void save(); }
function pickWeight(event: Event) { draft.value.fontWeight = Number((event.target as HTMLSelectElement).value); void save(); }
function pickHeadingFont(id: string) { draft.value.headingFont = id; void save(); }
function pickBackground(value: Background) {
  draft.value.background = value.color ?? '#101113';
  if (value.kind === 'gradient') draft.value.backgroundGradient = value.gradient;
  else delete draft.value.backgroundGradient;
  void save();
}
function pickBackgroundColor() { delete draft.value.backgroundGradient; void save(); }
async function rename() { const value = name.value.trim(); if (!value) { name.value = props.channel.name; return; } await content.renameChannel(props.channel.id, value); }
async function command(command: TimerCommand) {
  if (!canEdit.value || busy.value) return;
  if (command.type === 'arm' && (scheduleError.value || saveError.value || content.saving)) return;
  if (command.type === 'restart' && timer.value?.runtime.running && !await confirmAction({ title: 'Restart timer?', description: `“${props.channel.name}” will restart from its full duration wherever it is used.`, confirmLabel: 'Restart timer' })) return;
  busy.value = true; try { await timers.command(props.channel.id, command); } catch (error) { toast.error((error as Error).message); } finally { busy.value = false; }
}
async function editSchedule() { await command({ type: 'disarm' }); if (!armed.value) { await openSchedule(); document.querySelector<HTMLInputElement>('[aria-label="Scheduled date"], [aria-label="Start delay minutes"]')?.focus(); } }
async function useInStudio() {
  if (!canStudio.value || busy.value) return;
  busy.value = true;
  try {
    await studio.ensureLoaded(); if (!studio.selectedScene) await studio.addScene();
    const source = studio.state?.sources.find(source => source.kind === 'channel' && source.channelId === props.channel.id);
    if (source) {
      const layer = studio.selectedScene?.layers.find(layer => layer.sourceId === source.id);
      if (layer) studio.selectedLayerId = layer.id;
      else await studio.addLayer({ name: props.channel.name, kind: 'source', sourceId: source.id, channelStyle: 'overlay', x: 8, y: 72, width: 42, height: 16, background: '#00000000' });
    } else {
      const id = shortId('source'); await studio.addSource({ id, name: props.channel.name, kind: 'channel', channelId: props.channel.id, loop: false, audio: { volume: 1, muted: true, mode: 'follow', delayMs: 0 } });
      studio.selectedLayerId = studio.selectedScene?.layers.find(layer => layer.sourceId === id)?.id ?? null;
    }
    await navigateWorkspace(() => router.push('/studio'));
  } catch (error) { toast.error((error as Error).message); } finally { busy.value = false; }
}
function siblingTime(id: string) { const timer = timers.snapshot.value?.timers.find(timer => timer.channelId === id); return timer?.runtime.schedule?.status === 'armed' ? 'Scheduled' : timer ? timerText(timer.config, timer.runtime, timers.now.value) : 'Ready'; }
async function closeSettings() { editing.value = false; await nextTick(); editTrigger.value?.focus(); }
async function toggleSettings() { if (editing.value) return closeSettings(); editing.value = true; await nextTick(); document.querySelector<HTMLButtonElement>('#timer-settings .timer-tabs button')?.focus(); }
async function openSchedule() { editing.value = true; tab.value = 'schedule'; await nextTick(); document.querySelector<HTMLButtonElement>('#timer-tab-schedule')?.focus(); }
async function openAfterTimer() { editing.value = true; tab.value = 'timing'; detail.value = 'after'; await nextTick(); const heading = document.querySelector<HTMLElement>('[aria-controls="timer-after-settings"]'); heading?.closest('section')?.scrollIntoView({ block: 'nearest' }); heading?.focus({ preventScroll: true }); }
function switchActions(enabled: boolean) { draft.value = withTimerAfter(draft.value, { ...timerAfter(draft.value), enabled }); }
function openPlayback() { if (scheduled.value) { void openSchedule(); return; } editing.value = true; tab.value = 'timing'; detail.value = 'program'; }
async function navigateTab(event: KeyboardEvent) { if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return; event.preventDefault(); const tabs = settingsTabs.value, index = tabs.indexOf(tab.value); tab.value = tabs[event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length]!; await nextTick(); document.getElementById(`timer-tab-${tab.value}`)?.focus(); }
</script>
<template>
  <section class="timer-workspace" :class="{ 'is-editing': editing, 'has-schedule': scheduled }" aria-label="Timer workspace">
    <ChannelRail kind="timer" class="timer-library" :status-for="siblingTime" />

    <main class="timer-main">
      <div ref="stage" class="timer-stage" :style="{ '--timer-rest': `${rest}px` }">
        <header class="timer-main-heading">
          <div>
            <h1>{{ channel.name }}</h1>
            <p>{{ title }}</p>
          </div>
          <div class="timer-heading-actions">
            <button ref="editTrigger" type="button" class="timer-button timer-edit-toggle" :aria-expanded="editing" aria-controls="timer-settings" @click="toggleSettings"><SlidersHorizontal :size="14" />Edit timer</button>
            <button type="button" class="timer-button" :disabled="busy || !canStudio" @click="useInStudio"><Clapperboard :size="14" />Use in Studio<ArrowUpRight :size="13" /></button>
          </div>
        </header>

        <div v-if="timers.error.value" class="timer-error" role="status">{{ timers.error.value }}<button type="button" class="timer-text-button" @click="timers.refresh">Retry</button></div>
        <div ref="picture" class="timer-preview"><TimerFace :channel-id="channel.id" :config="pictured" /></div>

        <div class="timer-transport">
          <div class="timer-start-group">
            <button type="button" class="timer-button timer-play" :disabled="!timer || !canEdit || fixed || busy || content.saving" @click="command({ type: timer?.runtime.running ? 'pause' : 'start' })">
              <Pause v-if="timer?.runtime.running" :size="15" /><Play v-else :size="15" />
              {{ armed || readyToArm ? 'Start now' : timer?.runtime.running ? 'Pause' : timer?.runtime.finished ? 'Restart timer' : runtimeLabel === 'Paused' ? 'Resume timer' : 'Start timer' }}
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger as-child>
                <button type="button" class="timer-icon timer-more-button" aria-label="More timer controls"><MoreHorizontal :size="18" /></button>
              </DropdownMenuTrigger>
              <DropdownMenuContent class="timer-controls-menu" align="start" side="top" :side-offset="8" aria-label="Timer controls">
                <DropdownMenuItem :disabled="!canEdit || busy || armed || draft.mode !== 'countdown'" @select="command({ type: 'adjust', deltaMs: 60000 })"><Plus :size="14" /><span>Add a minute</span><span class="timer-menu-value" aria-hidden="true">+1:00</span></DropdownMenuItem>
                <DropdownMenuItem :disabled="!canEdit || busy || armed || draft.mode !== 'countdown'" @select="command({ type: 'adjust', deltaMs: -60000 })"><Minus :size="14" /><span>Remove a minute</span><span class="timer-menu-value" aria-hidden="true">−1:00</span></DropdownMenuItem>
                <DropdownMenuItem :disabled="!canEdit || busy || fixed" @select="command({ type: 'restart' })"><RotateCcw :size="14" /><span>Restart timer</span></DropdownMenuItem>
                <DropdownMenuItem :disabled="!canEdit || busy || fixed" @select="command({ type: 'reset' })"><RotateCcw :size="14" /><span>Reset timer</span></DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem @select="openProjection(channel.id)"><ExternalLink :size="14" /><span>Open channel output</span></DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <span class="timer-runtime-status">{{ readyToArm ? 'Not armed' : runtimeLabel }}</span>
          </div>
          <ChannelProgramButton :key="channel.id" :channel="channel" />
        </div>

        <TimerEndCue :config="draft" :timer="timer" :can-edit="canEdit" :can-studio="canStudio" :busy="busy || content.saving" @edit="openAfterTimer" @enable="switchActions(true); save()" @stop="command({ type: 'cancel-actions' })" @restore="command({ type: 'restore-actions' })" />

        <div class="timer-channel-footer">
          <button v-if="scheduled" type="button" class="timer-text-button timer-schedule-status" :class="{ 'is-armed': armed }" @click="openSchedule"><CalendarClock :size="14" /><span>{{ scheduleStatus }}</span><ChevronRight :size="13" /></button>
          <button v-else type="button" class="timer-text-button" @click="openPlayback"><Repeat2 :size="13" />{{ fixed ? 'Always follows its clock' : draft.entry === 'restart' ? 'Starts afresh when it enters Program' : 'Continues when it enters Program' }}</button>
          <span :class="{ 'timer-error-text': saveError }"><Check v-if="!content.saving && !saveError" :size="13" />{{ content.saving ? 'Saving…' : saveError ? 'Changes not saved' : 'Saved on this station' }}</span>
        </div>

      </div>
    </main>

    <aside v-if="editing" id="timer-settings" class="panel timer-settings" aria-label="Edit timer" @keydown.esc.stop="closeSettings">
      <header class="timer-panel-heading">
        <SlidersHorizontal :size="14" />
        <h2>Timer settings</h2>
        <span v-if="content.saving" class="timer-saving-dot" title="Saving" />
        <button type="button" class="timer-icon" aria-label="Close timer settings" @click="closeSettings"><X :size="15" /></button>
      </header>

      <div class="timer-tabs-bar">
        <div class="timer-tabs" role="tablist" aria-label="Timer settings sections" @keydown="navigateTab">
          <button v-for="item in settingsTabs" :id="`timer-tab-${item}`" :key="item" type="button" role="tab" :aria-selected="tab === item" aria-controls="timer-settings-content" :tabindex="tab === item ? 0 : -1" @click="tab = item">{{ { timing: 'Timing', schedule: 'Schedule', appearance: 'Appearance' }[item] }}</button>
        </div>
      </div>

      <div id="timer-settings-content" class="timer-settings-body" role="tabpanel" :aria-labelledby="`timer-tab-${tab}`">
        <div v-if="armed && tab === 'timing'" class="timer-armed-settings"><span><AlarmClockCheck :size="14" />Scheduled · Timing locked</span><button type="button" class="timer-button" :disabled="busy || !canEdit" @click="editSchedule"><Pencil :size="13" />Edit schedule</button></div>
        <fieldset :disabled="!canEdit || armed && tab === 'timing'" class="timer-fields-root">
          <template v-if="tab === 'timing'">
            <div class="timer-card">
              <div class="timer-card-row timer-card-row-stack">
                <label class="timer-field" for="timer-name">Name
                  <input id="timer-name" v-model="name" maxlength="100" @change="rename" />
                </label>
              </div>
              <div class="timer-card-row">
                <TimerTypePicker v-model="draft.mode" @change="changeMode" />
              </div>
              <div v-if="draft.mode === 'countdown'" class="timer-card-row timer-card-row-stack">
                <span class="timer-field-label">Duration</span>
                <div class="timer-duration">
                  <label data-field-group class="timer-unit-input"><input v-model="minutes" type="number" min="0" max="44640" aria-label="Duration minutes" @change="save" /><span>min</span></label>
                  <span class="timer-duration-sep" aria-hidden="true">:</span>
                  <label data-field-group class="timer-unit-input"><input v-model="seconds" type="number" min="0" max="59" aria-label="Duration seconds" @change="save" /><span>sec</span></label>
                </div>
              </div>
              <div v-if="draft.mode === 'date'" class="timer-card-row timer-card-row-stack">
                <label class="timer-field">Ends at
                  <input v-model="targetDate" type="datetime-local" aria-label="Timer target date" @change="save" />
                  <small>{{ stationZone.replaceAll('_', ' ') }} · Station time</small>
                </label>
              </div>
              <div v-if="draft.mode === 'clock'" class="timer-card-row">
                <label class="timer-field timer-field-row"><span>Time zone</span>
                  <select v-model="draft.timeZone" @change="save">
                    <option v-for="zone in zones" :key="zone" :value="zone">{{ zone.replaceAll('_', ' ') }}</option>
                  </select>
                </label>
              </div>
            </div>

            <section v-if="!fixed && !scheduled" class="timer-detail">
              <button type="button" class="timer-detail-heading" :aria-expanded="detail === 'program'" aria-controls="timer-program-settings" @click="detail = detail === 'program' ? '' : 'program'">
                <span>On Program</span>
                <small>{{ draft.entry === 'continue' ? 'Continue' : 'Start afresh' }}</small>
                <ChevronDown :size="13" />
              </button>
              <div v-if="detail === 'program'" id="timer-program-settings" class="timer-detail-content">
                <div class="timer-radio-group">
                  <label class="timer-radio" :class="{ 'is-selected': draft.entry === 'continue' }">
                    <input v-model="draft.entry" type="radio" value="continue" @change="save" />
                    <span><strong>Continue</strong><small>Pick up from the current time.</small></span>
                  </label>
                  <label class="timer-radio" :class="{ 'is-selected': draft.entry === 'restart' }">
                    <input v-model="draft.entry" type="radio" value="restart" @change="save" />
                    <span><strong>Start afresh</strong><small>Restart from the full duration.</small></span>
                  </label>
                </div>
                <label class="timer-field timer-field-row"><span>When it leaves</span>
                  <select v-model="draft.exit" aria-label="When it leaves Program" @change="save">
                    <option value="run">Keep running</option>
                    <option value="pause">Pause</option>
                  </select>
                </label>
              </div>
            </section>

            <template v-if="['countdown', 'date'].includes(draft.mode)">
              <section class="timer-detail">
                <button type="button" class="timer-detail-heading" :aria-expanded="detail === 'zero'" aria-controls="timer-zero-settings" @click="detail = detail === 'zero' ? '' : 'zero'">
                  <span>At zero</span>
                  <small>{{ { hold: 'Hold', overtime: 'Overtime', message: 'Message' }[draft.atZero] }}</small>
                  <ChevronDown :size="13" />
                </button>
                <div v-if="detail === 'zero'" id="timer-zero-settings" class="timer-detail-content">
                  <label class="timer-field timer-field-row"><span>Timer display</span>
                    <select v-model="draft.atZero" @change="save">
                      <option value="hold">Hold at 00:00</option>
                      <option v-if="draft.mode === 'countdown'" value="overtime">Count overtime</option>
                      <option value="message">Show message</option>
                    </select>
                  </label>
                  <label v-if="draft.atZero === 'message'" class="timer-field">Message
                    <input v-model="draft.endMessage" maxlength="160" @change="save" />
                  </label>
                  <label v-if="draft.mode === 'countdown'" class="timer-switch-row">
                    <span>Change color in the final minute</span>
                    <span class="timer-switch"><input v-model="draft.warning" type="checkbox" @change="save" /><span aria-hidden="true" /></span>
                  </label>
                </div>
              </section>

              <TimerAfterSettings :key="channel.id" v-model="draft" :open="detail === 'after'" :can-studio="canStudio" @toggle="detail = detail === 'after' ? '' : 'after'" @change="save" />
            </template>
          </template>

          <template v-else-if="tab === 'schedule'">
            <section v-if="armed" class="timer-armed-summary" aria-label="Armed timer schedule">
              <div class="timer-schedule-armed-heading"><AlarmClockCheck :size="16" /><h3>Armed</h3></div>
              <TimerScheduleCue label="Starts automatically" :at="scheduledStart" :time-zone="schedule.timeZone" />
              <TimerScheduleCue :label="draft.mode === 'elapsed' ? 'Count up' : 'Finishes at'" :at="draft.mode === 'elapsed' ? null : scheduleFinish" text="Until you stop it" :time-zone="schedule.timeZone" />
              <p class="timer-schedule-zone-line"><Globe2 :size="13" />{{ schedule.timeZone.replaceAll('_', ' ') }}</p>
              <dl class="timer-schedule-facts"><dt>While waiting</dt><dd>{{ { timer: 'Show timer', message: 'Holding message', hidden: 'Hidden' }[schedule.waiting] }}</dd><dt>At start</dt><dd>{{ schedule.takeOnStart ? 'Show on Program' : 'Keep current Program' }}</dd><dt>After timer</dt><dd>{{ timerAfter(draft).acts ? `${timerAfter(draft).steps.length} action${timerAfter(draft).steps.length === 1 ? '' : 's'}` : 'No action' }}</dd></dl>
            </section>
            <TimerScheduleEditor v-else v-model="schedule" :countdown="draft.mode === 'countdown'" :can-studio="canStudio" :error="scheduleError" @change="save" @invalid="scheduleInvalid = $event">
              <template #summary><TimerScheduleCue :label="cueStarts ? 'Starts automatically' : 'Finishes at'" :at="cueStarts ? scheduledStart : scheduleFinish" :time-zone="schedule.timeZone" /></template>
            </TimerScheduleEditor>
            <p v-if="timer?.runtime.schedule?.message" class="timer-help" role="status">{{ timer.runtime.schedule.message }}</p>
            <p v-if="armed && schedule.takeOnStart && studio.status.state !== 'running'" class="timer-help timer-error-text" role="status">The engine is not ready. Start it before the scheduled Program change.</p>
          </template>

          <template v-else>
            <section class="timer-group">
              <h3 class="timer-group-title">Timer</h3>
              <div class="timer-card">
                <div class="timer-card-row timer-card-row-stack">
                  <div class="timer-looks" role="group" aria-label="Timer style">
                    <button v-for="look in (['minimal', 'flip', 'digital'] as const)" :key="look" type="button" :aria-label="{ minimal: 'Minimal', flip: 'Flip', digital: 'Digital' }[look]" :aria-pressed="draft.style === look" :class="`timer-look-${look}`" @click="draft.style = look; save()">
                      <span class="timer-look-preview" aria-hidden="true"><b>05:00</b></span>
                      <span class="timer-look-label">{{ { minimal: 'Minimal', flip: 'Flip', digital: 'Digital' }[look] }}</span>
                    </button>
                  </div>
                </div>
                <div class="timer-card-row">
                  <div class="timer-field timer-field-row"><span>Font</span>
                    <FontPicker label="Timer font" :value="font" :disabled="!canEdit" @change="pickFont" @preview="tried = $event ? { fontFamily: $event } : {}" />
                  </div>
                </div>
                <div class="timer-card-row">
                  <label class="timer-field timer-field-row"><span>Weight</span>
                    <select aria-label="Timer font weight" :value="closestWeight(font, draft.fontWeight ?? 400)" :disabled="weights.length < 2" @change="pickWeight"><option v-for="step in weights" :key="step" :value="step">{{ WEIGHT_NAMES[step] }}</option></select>
                  </label>
                </div>
                <div class="timer-card-row">
                  <div class="timer-field timer-field-row">
                    <span>Color</span>
                    <label class="timer-color">
                      <span class="timer-color-swatch" :style="{ backgroundColor: draft.color }" aria-hidden="true" />
                      <input v-model="draft.color" type="color" aria-label="Timer color" @change="save" />
                      <code>{{ draft.color.slice(1).toUpperCase() }}</code>
                    </label>
                  </div>
                </div>
              </div>
            </section>

            <section class="timer-group">
              <h3 class="timer-group-title">Channel design</h3>
              <div class="timer-card">
                <div class="timer-card-row">
                  <label class="timer-switch-row">
                    <span>Show heading &amp; subheading</span>
                    <span class="timer-switch"><input v-model="draft.showHeadings" type="checkbox" aria-label="Show heading and subheading" @change="save" /><span aria-hidden="true" /></span>
                  </label>
                </div>
                <div class="timer-card-row timer-card-row-stack" :class="{ 'is-dimmed': !draft.showHeadings }">
                  <label class="timer-field">Heading
                    <input v-model="draft.heading" maxlength="100" @change="save" />
                  </label>
                </div>
                <div class="timer-card-row timer-card-row-stack" :class="{ 'is-dimmed': !draft.showHeadings }">
                  <label class="timer-field">Subheading
                    <input v-model="draft.subheading" maxlength="160" @change="save" />
                  </label>
                </div>
                <div class="timer-card-row" :class="{ 'is-dimmed': !draft.showHeadings }">
                  <div class="timer-field timer-field-row"><span>Font</span>
                    <FontPicker label="Heading font" :value="draft.headingFont ?? 'inter'" :disabled="!canEdit" @change="pickHeadingFont" @preview="tried = $event ? { headingFont: $event } : {}" />
                  </div>
                </div>
                <div class="timer-card-row timer-card-row-stack">
                  <span class="timer-field-label">Background</span>
                  <BackgroundPresetPicker :model-value="background" :disabled="!canEdit" label="Timer backgrounds" @update:model-value="pickBackground" />
                </div>
                <div class="timer-card-row">
                  <div class="timer-field timer-field-row">
                    <span>Custom colour</span>
                    <label class="timer-color">
                      <span class="timer-color-swatch" :style="{ backgroundColor: draft.background }" aria-hidden="true" />
                      <input v-model="draft.background" type="color" aria-label="Channel background" @change="pickBackgroundColor" />
                      <code>{{ draft.background.slice(1).toUpperCase() }}</code>
                    </label>
                  </div>
                </div>
              </div>
            </section>

            <div class="timer-studio-hint">
              <Clapperboard :size="15" />
              <div>
                <p>Build imagery, layers and creative layouts in Studio.</p>
                <button type="button" class="timer-text-button" :disabled="!canStudio || busy" @click="useInStudio">Open Studio<ArrowUpRight :size="13" /></button>
              </div>
            </div>
          </template>
        </fieldset>
      </div>

      <footer class="timer-inspector-footer" :class="{ 'timer-schedule-footer': tab === 'schedule' && scheduled }">
        <template v-if="tab === 'schedule' && scheduled">
          <p class="timer-schedule-reminder"><Info :size="13" /><span>Keep Lumen open and your Mac awake.</span></p>
          <p v-if="content.saving || saveError" class="timer-help" :class="{ 'timer-error-text': saveError }" role="status">{{ content.saving ? 'Saving changes…' : 'Changes not saved' }}</p>
          <div v-if="armed" class="timer-schedule-footer-actions"><button type="button" class="timer-button" :disabled="busy || !canEdit" @click="editSchedule"><Pencil :size="13" />Edit schedule</button><button type="button" class="timer-button" :disabled="busy || !canEdit" @click="command({ type: 'disarm' })">Cancel schedule</button></div>
          <button v-else-if="readyToArm" type="button" class="timer-button timer-primary" :disabled="!timer || !canEdit || busy || content.saving || !!scheduleError || saveError || schedule.takeOnStart && !canStudio" @click="command({ type: 'arm' })"><AlarmClockCheck :size="15" />{{ busy ? 'Arming…' : 'Arm timer' }}</button>
          <span v-else class="timer-schedule-footer-state">{{ runtimeLabel }} · Use the controls beneath the preview.</span>
        </template>
        <template v-else><span class="timer-status-dot" :class="{ 'is-saving': content.saving, 'is-error': saveError }" /><span>{{ content.saving ? 'Saving changes…' : saveError ? 'Changes not saved' : 'Saved on this station' }}</span></template>
      </footer>
    </aside>
  </section>
</template>
