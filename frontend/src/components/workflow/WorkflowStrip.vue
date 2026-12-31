<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue';
import { useEventListener, useIntervalFn } from '@vueuse/core';
import { Check, Hand, LoaderCircle, Pause, Play, SkipForward, Square, TriangleAlert } from 'lucide-vue-next';
import { useSettled } from '@/components/remote/useSettled';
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

const strip = ref<HTMLElement | null>(null), place = ref({ x: 0, y: 0, ready: false }), GAP = 8;
let taken: typeof workspaceStrip.value = null;
/** Above the dock, or below it when there is no room. Never over a button that changes what is live, nor over the list of
 * workflows: it goes to the side for them, but no further than it has to. */
function measure() {
  if (!strip.value) return;
  const height = strip.value.offsetHeight, width = Math.min(620, innerWidth - 20), dock = workspaceDockElement.value?.getBoundingClientRect(), page = document.querySelector('.application-workspace');
  const least = (page?.querySelector('.workflow-rail')?.getBoundingClientRect().right ?? 0) + 10, most = innerWidth - width - 10, middle = Math.round(clamp(least, (dock?.width ? dock.left + dock.width / 2 : innerWidth / 2) - width / 2, most));
  // A floating Multiview stays open on this page.
  const live = [...document.querySelectorAll(LIVE_CONTROLS)].map(item => item.getBoundingClientRect()).filter(box => box.width), sides = live.flatMap(box => [Math.floor(box.left) - GAP - width, Math.ceil(box.right) + GAP]).filter(x => x >= least && x <= most);
  const beside = (y: number) => [middle, ...sides].filter(x => !live.some(box => box.right > x && box.left < x + width && box.bottom > y && box.top < y + height)).sort((a, b) => Math.abs(a - middle) - Math.abs(b - middle))[0];
  const spots = [...dock?.width ? [dock.top - GAP - height, dock.bottom + GAP] : [innerHeight - height - 20], (page?.querySelector('header')?.getBoundingClientRect().bottom ?? 0) + 12];
  const y = spots.find(y => y >= GAP && y + height <= innerHeight - GAP && beside(y) !== undefined) ?? Math.max(GAP, spots[0]!), x = beside(y) ?? middle;
  if (!place.value.ready || x !== place.value.x || y !== place.value.y) place.value = { x, y, ready: true };
  // Open windows leave it free (useDialogViewport), and so does what the canvas shows.
  if (taken?.top !== y || taken.bottom !== y + height || workspaceStrip.value !== taken) workspaceStrip.value = taken = { top: y, bottom: y + height };
}
watch([strip, workspaceDockTarget, workspaceDockElement], measure, { flush: 'post' });
useEventListener(window, ['resize', 'pointermove'], event => { if (event.type === 'resize' || (event as PointerEvent).buttons) measure(); });
useIntervalFn(measure, 400);
onUnmounted(() => { if (workspaceStrip.value === taken) workspaceStrip.value = null; });
</script>

<template>
  <Teleport :to="workspaceDockTarget">
    <!-- Not focused by a click: Space stays with whatever had the keyboard, such as Cut in Studio. -->
    <section ref="strip" class="workflow-strip" :class="{ 'is-warning': words.warning, 'is-paused': paused }" :aria-label="rehearsal ? 'Rehearsal' : 'Running workflow'" :style="{ left: `${place.x}px`, top: `${place.y}px`, visibility: place.ready ? undefined : 'hidden' }" @pointerdown.stop @mousedown.prevent @keydown.space.stop @keydown.enter.stop>
      <span class="workflow-strip-sign" aria-hidden="true"><template v-if="words.sign === 'time'">{{ words.time }}</template><component :is="icons[words.sign]" v-else :size="17" :class="{ spin: words.sign === 'loading' }" /></span>
      <component :is="rehearsal ? 'span' : 'button'" :type="rehearsal ? undefined : 'button'" class="workflow-strip-words" :title="rehearsal ? undefined : `Open ${run.name}`" @click="rehearsal || emit('open')"><strong>{{ words.title }}</strong><small>{{ text }}</small></component>
      <span class="workflow-strip-acts">
        <button type="button" class="workflow-strip-next" :class="{ 'is-asked': words.sign === 'next' }" :aria-disabled="!words.next || done || busy" :style="{ visibility: words.next && !done ? undefined : 'hidden' }" :title="words.next && `Next: ${words.next}`" @click="press('next', $event)"><SkipForward :size="14" />Next</button>
        <button type="button" class="workflow-strip-pause" :class="{ 'is-asked': paused }" :aria-disabled="done || busy" :style="{ visibility: done ? 'hidden' : undefined }" @click="press(paused ? 'continue' : 'pause', $event)"><component :is="paused ? Play : Pause" :size="14" />{{ paused ? 'Continue' : 'Pause' }}</button>
        <button type="button" class="workflow-strip-stop" :aria-disabled="busy" @click="press('stop', $event)"><component :is="done ? Check : Square" :size="13" />{{ done ? 'Close' : 'Stop' }}</button>
      </span>
    </section>
  </Teleport>
  <!-- A real one is read out on every page, by WorkflowBackstage. -->
  <Teleport v-if="rehearsal" to="body"><p class="sr-only" aria-live="polite">{{ `${words.title}. ${text}` }}</p></Teleport>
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
