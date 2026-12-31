<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { useEventListener, useIntervalFn } from '@vueuse/core';
import { Check, Hand, LoaderCircle, Pause, Play, SkipForward, Square, TriangleAlert } from 'lucide-vue-next';
import { useSettled } from '@/components/remote/useSettled';
import { useFront } from '@/composables/useCardPlace';
import { useWorkflowShows } from '@/composables/useWorkflowShows';
import { workspaceDockElement, workspaceDockTarget, workspaceStrip } from '@/composables/useWorkspaceDock';
import { LIVE_CONTROLS } from '@/lib/remote/card-place';
import { clamp } from '@/lib/workflow-geometry';
import { runWords } from '@/lib/workflow-words';
import type { WorkflowCommand, WorkflowRun } from '../../../../shared/workflows';

/** A running workflow in one line, right above the dock: what is on, what comes next, and the three buttons for it. Its
 * width never changes, so that no button moves away from under a finger. */
const props = defineProps<{ run: WorkflowRun; now: number; rehearsal?: boolean; busy?: boolean }>();
const emit = defineEmits<{ command: [type: WorkflowCommand['type']]; open: [] }>();
const { screenName } = useWorkflowShows();
const words = computed(() => runWords(props.run, props.now, screenName)), done = computed(() => props.run.state === 'done'), paused = computed(() => props.run.state === 'paused');
/** Nobody should wonder whether the screens really change. */
const text = computed(() => !props.rehearsal ? words.value.text : done.value ? 'The rehearsal is over.' : `Rehearsal · ${words.value.text}`);
const icons = { next: Hand, loading: LoaderCircle, paused: Pause, alert: TriangleAlert, done: Check };
// It may move on by itself just before someone presses Next. That press was meant for the card before.
const settled = useSettled(() => `${props.run.id} ${props.run.step}`, true);
function press(type: WorkflowCommand['type'], event: MouseEvent) {
  // The second click of a double click would skip one more card.
  if (props.busy || event.detail > 1 || type === 'next' && !settled.value) return;
  emit('command', type);
}

/** Multiview that fills the screen hides the rest of the page, so its own top bar has the strip then. A single picture that
 * fills it stays free. */
const { full } = useFront(), wide = computed(() => full.value?.querySelector('header') ? full.value : null);
const strip = ref<HTMLElement | null>(null), place = ref<{ x: number; y: number; width?: number; ready: boolean }>({ x: 0, y: 0, ready: false }), GAP = 8;
let taken: typeof workspaceStrip.value = null;
/** `room` is what it takes from the end of the page. Open windows leave it free by themselves (useDialogViewport). */
function put(next: { x: number; y: number; width?: number }, height: number, room = 0) {
  const { x, y, width, ready } = place.value;
  if (!ready || next.x !== x || next.y !== y || next.width !== width) place.value = { ...next, ready: true };
  if (taken?.top !== next.y || taken.bottom !== next.y + height || workspaceStrip.value !== taken) workspaceStrip.value = taken = { top: next.y, bottom: next.y + height };
  const { style } = document.documentElement, words = `${room}px`;
  if (style.getPropertyValue('--strip-room') !== words) style.setProperty('--strip-room', words);
}
/** The widest free stretch of a page’s top bar, if the strip fits in it. It stays where it is while it has room there. */
function inBar(bar: Element, height: number) {
  const { left, right, top, height: tall } = bar.getBoundingClientRect();
  let from = left, best = { from, to: from };
  for (const box of [...[...bar.children].map(item => item.getBoundingClientRect()).filter(box => box.width).sort((a, b) => a.left - b.left), { left: right, right }]) {
    if (box.left - from > best.to - best.from) best = { from, to: box.left };
    from = Math.max(from, box.right);
  }
  const least = best.from + 20, most = best.to - 20, width = Math.min(620, most - least);
  if (width < 440 || tall < height + 4) return null;
  const stays = place.value.width === width && place.value.x >= least && place.value.x + width <= most;
  return { x: stays ? place.value.x : Math.round((least + most - width) / 2), y: Math.round(top + (tall - height) / 2), width };
}
/** Above the dock, or below it when there is no room. Never over a button that changes what is live, nor over the list of
 * workflows: it goes to the side for them, but no further than it has to. A page without the dock has it in its top bar:
 * further down it would lie over the scenes of Multiview. */
function measure() {
  if (!strip.value) return;
  const height = strip.value.offsetHeight, width = Math.min(620, innerWidth - 20), dock = wide.value ? undefined : workspaceDockElement.value?.getBoundingClientRect(), frame = wide.value ?? document.querySelector('.application-workspace');
  const bar = dock?.width ? null : frame?.querySelector('header'), free = bar && inBar(bar, height);
  if (free) return put(free, height);
  const least = (frame?.querySelector('.workflow-rail')?.getBoundingClientRect().right ?? 0) + 10, most = innerWidth - width - 10, middle = Math.round(clamp(least, (dock?.width ? dock.left + dock.width / 2 : innerWidth / 2) - width / 2, most));
  const live = [...frame?.querySelectorAll(LIVE_CONTROLS) ?? []].map(item => item.getBoundingClientRect()).filter(box => box.width), sides = live.flatMap(box => [Math.floor(box.left) - GAP - width, Math.ceil(box.right) + GAP]).filter(x => x >= least && x <= most);
  const beside = (y: number) => [middle, ...sides].filter(x => !live.some(box => box.right > x && box.left < x + width && box.bottom > y && box.top < y + height)).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0];
  const spots = [...dock?.width ? [dock.top - GAP - height, dock.bottom + GAP] : [innerHeight - height - 20], (frame?.querySelector('header')?.getBoundingClientRect().bottom ?? 0) + 12];
  const y = spots.find(y => y >= GAP && y + height <= innerHeight - GAP && beside(y) !== undefined) ?? Math.max(GAP, spots[0]!);
  put({ x: beside(y) ?? middle, y }, height, y < innerHeight / 2 ? 0 : dock?.width ? height + GAP : innerHeight - y);
}
watch([strip, wide, workspaceDockTarget, workspaceDockElement], measure, { flush: 'post' });
useEventListener(window, ['resize', 'pointermove'], event => { if (event.type === 'resize' || (event as PointerEvent).buttons) measure(); });
useIntervalFn(measure, 400);
onUnmounted(() => { if (workspaceStrip.value === taken) workspaceStrip.value = null; });
</script>

<template>
  <Teleport :to="wide ?? workspaceDockTarget">
    <!-- Not focused by a click: Space stays with whatever had the keyboard, such as Cut in Studio. -->
    <section ref="strip" class="workflow-strip" :class="{ 'is-warning': words.warning, 'is-paused': paused }" :aria-label="rehearsal ? 'Rehearsal' : 'Running workflow'" :style="{ left: `${place.x}px`, top: `${place.y}px`, width: place.width && `${place.width}px`, visibility: place.ready ? undefined : 'hidden' }" @pointerdown.stop @mousedown.prevent @keydown.space.stop @keydown.enter.stop>
      <span class="workflow-strip-sign" aria-hidden="true"><template v-if="words.sign === 'time'">{{ words.time }}</template><component :is="icons[words.sign]" v-else :size="17" :class="{ spin: words.sign === 'loading' }" /></span>
      <component :is="rehearsal ? 'span' : 'button'" :type="rehearsal ? undefined : 'button'" class="workflow-strip-words" :title="rehearsal ? undefined : `Open ${run.name}`" @click="rehearsal || emit('open')"><strong>{{ words.title }}</strong><small>{{ text }}</small></component>
      <span class="workflow-strip-acts">
        <button type="button" class="workflow-strip-next" :class="{ 'is-asked': words.sign === 'next' }" :aria-disabled="!words.next || done || busy" :style="{ visibility: words.next && !done ? undefined : 'hidden' }" :title="words.next && `Next: ${words.next}`" @click="press('next', $event)"><SkipForward :size="14" />Next</button>
        <button type="button" class="workflow-strip-pause" :class="{ 'is-asked': paused }" :aria-disabled="done || busy" :style="{ visibility: done ? 'hidden' : undefined }" @click="press(paused ? 'continue' : 'pause', $event)"><component :is="paused ? Play : Pause" :size="14" />{{ paused ? 'Continue' : 'Pause' }}</button>
        <button type="button" class="workflow-strip-stop" :aria-disabled="busy" @click="press('stop', $event)"><component :is="done ? Check : Square" :size="13" />{{ done ? 'Close' : 'Stop' }}</button>
      </span>
    </section>
  </Teleport>
  <Teleport to="body"><p class="sr-only" aria-live="polite">{{ `${words.title}. ${text}` }}</p></Teleport>
</template>

<style scoped>
/* A window that is open lets everything beside its panel through, except what says otherwise. */
.workflow-strip { position: fixed; z-index: 59; display: flex; pointer-events: auto; align-items: center; gap: 12px; width: min(620px, calc(100vw - 20px)); padding: 8px 9px 8px 10px; border: 1px solid var(--border-glow); border-radius: 14px; background: var(--surface-3); box-shadow: var(--shadow-floating); color: var(--text-primary); font-size: 12px; animation: workflow-strip-in .18s ease-out; }
.workflow-strip-sign { display: grid; flex: none; place-items: center; min-width: 56px; height: 38px; padding: 0 9px; border: 1px solid var(--selection-border); border-radius: 9px; background: var(--accent-soft); color: var(--accent); font-size: 14px; font-weight: 600; font-variant-numeric: tabular-nums; }
.is-warning .workflow-strip-sign { border-color: var(--status-pending-border); background: var(--status-pending-fill); color: var(--status-pending); }
.workflow-strip-words { flex: 1; min-width: 0; padding: 2px 4px; border-radius: 6px; text-align: left; }
button.workflow-strip-words:hover strong { text-decoration: underline; text-underline-offset: 3px; text-decoration-color: var(--text-subtle); }
.workflow-strip-words > * { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.workflow-strip-words strong { font-size: 13px; font-weight: 600; line-height: 1.4; }
.workflow-strip-words small { color: var(--text-muted); font-size: 11.5px; line-height: 1.45; }
.is-warning .workflow-strip-words small { color: var(--status-pending); }
.workflow-strip-acts { display: flex; flex: none; gap: 6px; }
.workflow-strip-acts button { display: flex; align-items: center; justify-content: center; gap: 7px; height: 36px; border: 1px solid var(--border-glow); border-radius: 9px; background: var(--surface-2); font-size: 12px; font-weight: 550; transition: background-color .12s, border-color .12s; }
.workflow-strip-next { width: 74px; } .workflow-strip-pause { width: 96px; } .workflow-strip-stop { width: 76px; }
.workflow-strip-acts button:hover { background: #ffffff14; }
.workflow-strip-acts button.is-asked { border-color: var(--accent); background: var(--accent); color: var(--accent-foreground); }
.workflow-strip-acts button.is-asked:hover { background: var(--accent-hover); }
.workflow-strip-stop > svg { color: var(--text-muted); }
.workflow-strip button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.spin { animation: workflow-strip-spin 1s linear infinite; }
@keyframes workflow-strip-in { from { opacity: 0; transform: translateY(6px); } }
@keyframes workflow-strip-spin { to { transform: rotate(360deg); } }
@media (max-width: 619px) { .workflow-strip { flex-wrap: wrap; gap: 8px 10px; } .workflow-strip-words { flex-basis: 60%; } .workflow-strip-acts { width: 100%; } .workflow-strip-acts button { flex: 1; } }
@media (pointer: coarse) { .workflow-strip-acts button { height: 44px; } }
@media (prefers-reduced-motion: reduce) { .workflow-strip, .spin { animation: none; } }
</style>
