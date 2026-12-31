<script setup lang="ts">
import { computed, ref } from 'vue';
import { ArrowRight, Workflow } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import { useSettled } from '@/components/remote/useSettled';
import { changeLine, list, sentence, type ChangeWords } from '@/lib/timer-actions';
import { timerNow, timerSnapshot, useTimers } from '@/lib/timer-client';
import { useIdentityStore } from '@/stores/identity';
import type { TimerSnapshot } from '../../../../shared/timers';

/** `place`: where it is on the screen. A tap meant for what was there a moment ago cancels nothing. */
const props = defineProps<{ timer: TimerSnapshot; seconds: number; changes: ChangeWords[]; place: string }>();
const timers = useTimers(), identity = useIdentityStore();
const settled = useSettled(() => props.place), busy = ref(false);
const canCancel = computed(() => identity.can(props.timer.channelId, 'author'));
/** What was cancelled before is back, wherever that was undone. */
const told = `timer-cancel-${props.timer.channelId}`;
toast.dismiss(told);

async function send(channelId: string, type: 'cancel-actions' | 'restore-actions') {
  try { await timers.command(channelId, { type }); return true; }
  catch (error) { toast.error((error as Error).message); return false; }
}
async function cancel() {
  if (!settled.value || busy.value) return;
  const { channelId, runtime, next } = props.timer, workflow = props.changes.find(change => change.workflow)?.where;
  const places = [...new Set(props.changes.filter(change => !change.workflow).map(change => change.where).filter(Boolean))];
  const stays = [places.length && `${sentence(list(places))} ${places.length === 1 ? 'stays as it is' : 'stay as they are'}.`, workflow && `${sentence(workflow)} won’t start.`].filter(Boolean).join(' ') || 'Nothing was switched.';
  busy.value = true;
  const done = await send(channelId, 'cancel-actions');
  busy.value = false;
  if (!done) return;
  // A toast keeps what the one before it with this id had, so everything is said. Until the timer ends, it can be taken back.
  if (timerSnapshot(channelId)?.runtime.actionsCancelled) toast.success(places.length || !workflow ? 'Switch cancelled' : 'Start cancelled', { id: told, description: `${stays} The timer keeps running.`, duration: Math.max(4000, next!.at - timerNow()),
    action: { label: 'Undo', onClick: () => { void send(channelId, 'restore-actions'); } } });
  // The timer may have ended between the press and the station.
  else toast.success('The rest was cancelled', { id: told, description: runtime.fired ? stays : 'The first switch had already happened.', duration: 6000, action: undefined });
}
</script>

<template>
  <article class="timer-warning" :aria-label="`${timer.name} is about to switch`">
    <span class="timer-warning-count" aria-hidden="true">{{ seconds }}</span>
    <div class="timer-warning-copy">
      <strong v-for="(change, index) in changes" :key="index">
        <template v-if="change.missing">{{ change.missing }}</template>
        <template v-else>
          <span v-if="change.workflow" aria-hidden="true"><Workflow :size="13" /> {{ sentence(changeLine(change)) }}</span>
          <span v-else aria-hidden="true">{{ sentence(change.where) }} <ArrowRight :size="12" /> {{ change.what }}</span>
          <span class="sr-only">{{ sentence(changeLine(change)) }}</span>
        </template>
      </strong>
      <p>{{ timer.runtime.fired ? `After ${timer.name}` : `When ${timer.name} ends` }}</p>
    </div>
    <!-- Not focused by a click: Space stays with whatever had the keyboard, such as Cut in Multiview. -->
    <button v-if="canCancel" type="button" :class="{ settled: settled && !busy }" :aria-disabled="!settled || busy" @mousedown.prevent @click="cancel">Cancel</button>
  </article>
</template>

<style scoped>
.timer-warning { display: flex; align-items: center; gap: 12px; width: 100%; padding: 14px; border: 1px solid var(--border-glow); border-radius: var(--radius-toast); background: var(--surface-3); box-shadow: var(--shadow-dialog); color: var(--text-primary); font-size: 12px; line-height: 1.5; pointer-events: auto; animation: timer-warning-in .18s ease-out; }
.timer-warning-count { display: grid; flex: none; place-items: center; min-width: 38px; height: 38px; padding: 0 6px; border: 1px solid color-mix(in srgb, var(--status-pending) 32%, transparent); border-radius: 10px; background: color-mix(in srgb, var(--status-pending) 12%, transparent); color: var(--status-pending); font-size: 17px; font-weight: 600; font-variant-numeric: tabular-nums; }
.timer-warning-copy { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.timer-warning-copy strong { display: block; font-size: 13px; font-weight: 600; }
.timer-warning-copy strong svg { display: inline; margin: -2px 1px 0; color: var(--text-muted); }
.timer-warning-copy p { margin: 2px 0 0; color: var(--text-muted); }
.timer-warning button { flex: none; min-height: 34px; padding: 7px 14px; border: 1px solid var(--border-glow); border-radius: 8px; background: var(--surface-2); color: var(--text-primary); font-size: 12px; font-weight: 500; line-height: 18px; opacity: .55; transition: opacity .15s; }
.timer-warning button.settled { opacity: 1; }
.timer-warning button:hover { border-color: rgba(255, 255, 255, .23); background: var(--bg-hover); }
.timer-warning button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
@keyframes timer-warning-in { from { opacity: 0; transform: translateY(-6px); } }
@media (pointer: coarse) { .timer-warning button { min-height: 44px; } }
@media (prefers-reduced-motion: reduce) { .timer-warning { animation: none; } }
</style>
