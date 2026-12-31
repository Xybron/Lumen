<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { Sparkles, ChevronDown, LoaderCircle, Undo2, X, Check } from 'lucide-vue-next';
import { ContextMenuRoot, ContextMenuTrigger, ContextMenuPortal, ContextMenuContent, ContextMenuItem, ContextMenuSeparator } from 'reka-ui';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { useConnectivityStore } from '@/stores/connectivity';
import ProBadge from '@/components/licensing/ProBadge.vue';
import { useAccessStore } from '@/stores/access';
import { useOverlayLayer } from '@/composables/useOverlayLayer';
import { worshipRequest } from '@/lib/worship/api';
import type { CleanupAction, CleanupResult } from '../../../../shared/authoring';
import { Notice } from '@/components/ui/notice';

const props = defineProps<{ kind: 'notes' | 'lyrics'; label: string; target: HTMLTextAreaElement | null; active: boolean; scopeKey: string; channelId?: string; disabled?: boolean;
  /** Of the song: a line with its name is no shout. */ title?: string;
  /** The words were cleaned up before this field opened. Undo and the note about it are the same as after a click here. */
  cleaned?: { before: string; after: string; notice: string } }>();
const emit = defineEmits<{ /** Undo brought these words back. */ undone: [text: string] }>();
const connectivity = useConnectivityStore();
const access = useAccessStore();
const proTimeNote = computed(() => access.plan !== 'pro' && access.status?.proTime ? ` Uses ${access.status.proTime.aiQuickMinutes} min of Pro time.` : '');
const text = defineModel<string>({ required: true });
const busy = ref(false), error = ref(''), notice = ref('');
const undo = ref<{ before: string; after: string } | null>(null);
const pending = ref<{ before: string; result: string } | null>(null);
const selection = ref({ start: 0, end: 0 });
const contextOpen = ref(false);
const { zIndex, covered } = useOverlayLayer(() => contextOpen.value);
let controller: AbortController | undefined, generation = 0;
const hasSelection = computed(() => selection.value.end > selection.value.start);
const cleanupHelp = computed(() => props.kind === 'lyrics'
  ? 'Lumen intelligently organizes your lyrics and removes repetitions and ad-libs. Uses selected text, or the whole song.'
  : 'Lumen intelligently refines your notes while preserving their meaning. Uses selected text, or the whole draft.');
function capture() { const el = props.target; selection.value = { start: el?.selectionStart ?? 0, end: el?.selectionEnd ?? 0 }; }
function cancel() { generation++; controller?.abort(); controller = undefined; busy.value = false; }
watch(() => [props.active, props.scopeKey], () => { cancel(); error.value = ''; notice.value = ''; undo.value = null; pending.value = null; });
watch(() => props.cleaned, value => { if (value) { undo.value = value; notice.value = value.notice; } }, { immediate: true });
watch(() => connectivity.internetUnavailable, offline => { if (offline && busy.value) { cancel(); notice.value = 'Intelligent cleanup paused while offline. Your draft is unchanged.'; } });
onBeforeUnmount(cancel);
async function write(value: string, start = value.length, end = start) {
  text.value = value;
  await nextTick();
  props.target?.focus({ preventScroll: true }); props.target?.setSelectionRange(start, end);
  props.target?.dispatchEvent(new Event('select')); capture();
}
function apply(before: string, result: string) {
  undo.value = { before, after: result }; pending.value = null;
  void write(result); notice.value = props.kind === 'lyrics' ? 'Lyrics cleaned' : 'Draft cleaned';
}
async function cleanup(action: CleanupAction = 'clean') {
  if (busy.value || props.disabled || !props.active) return;
  if (!access.requirePro('ai-writing') || connectivity.internetUnavailable) return;
  capture();
  const before = text.value, { start, end } = selection.value, selected = end > start;
  const source = selected ? before.slice(start, end) : before;
  if (!source.trim()) return;
  if (source.length > 20000) { error.value = 'Select a smaller portion to clean up (up to 20,000 characters).'; return; }
  const current = ++generation; controller?.abort(); controller = new AbortController(); busy.value = true; error.value = ''; notice.value = ''; pending.value = null;
  try {
    const result = await worshipRequest<CleanupResult>('/cleanup', { method: 'POST', signal: controller.signal, body: JSON.stringify({ kind: props.kind, action, text: source, ...(props.channelId ? { channelId: props.channelId } : {}), ...(props.title ? { title: props.title } : {}) }) });
    if (current !== generation || !props.active) return;
    // Selected spaces/newlines separate this edit from surrounding words.
    const edited = selected ? (source.match(/^\s*/)?.[0] ?? '') + result.text.trim() + (source.match(/\s*$/)?.[0] ?? '') : result.text;
    const replacement = selected ? before.slice(0, start) + edited + before.slice(end) : edited;
    if (props.kind === 'notes' && replacement.length > 20000) { error.value = 'This edit is too long. Select a smaller portion and try again.'; return; }
    if (text.value !== before) { pending.value = { before, result: replacement }; return; }
    if (replacement === before) { notice.value = 'Already clean'; return; }
    apply(before, replacement);
  } catch (cause) { if (current === generation) error.value = cause instanceof Error ? cause.message : 'Cleanup failed. Your draft is unchanged.'; }
  finally { if (current === generation) busy.value = false; }
}
function undoEdit() {
  if (!undo.value || text.value !== undo.value.after) return;
  const { before } = undo.value;
  void write(before); undo.value = null; notice.value = 'Original restored';
  emit('undone', before);
}
async function clipboard(action: 'copy' | 'cut' | 'paste') {
  capture(); const { start, end } = selection.value;
  try {
    if (action === 'paste') {
      const original = text.value;
      const value = await navigator.clipboard.readText();
      if (text.value !== original) return;
      if (props.kind === 'notes' && original.length - (end - start) + value.length > 20000) throw new Error('Text is too long.');
      await write(original.slice(0, start) + value + original.slice(end), start + value.length);
    } else {
      const before = text.value;
      await navigator.clipboard.writeText(before.slice(start, end));
      if (action === 'cut' && text.value === before) await write(before.slice(0, start) + before.slice(end), start);
    }
  } catch { error.value = 'Use the keyboard shortcut to copy, cut or paste here.'; }
}
</script>

<template>
  <div class="text-cleanup-field">
    <div class="cleanup-label-row">
      <span>{{ label }}</span>
      <div class="cleanup-tools">
        <button v-if="undo && text === undo.after" type="button" class="cleanup-action" aria-label="Undo cleanup" title="Restore text before cleanup" @click="undoEdit"><Undo2 :size="13" />Undo</button>
        <button v-if="busy" type="button" class="cleanup-action" @click="cancel"><LoaderCircle :size="13" class="cleanup-spinner" />Cleaning…<X :size="12" /></button>
        <template v-else>
          <button type="button" class="cleanup-action" :disabled="disabled || (access.allows('ai-writing') && (!text.trim() || connectivity.internetUnavailable))" :title="!access.allows('ai-writing') ? 'AI writing assistance is included with Pro' : connectivity.internetUnavailable ? 'Intelligent cleanup requires internet' : cleanupHelp + proTimeNote" @pointerdown="capture" @click="cleanup()"><Sparkles :size="13" />Clean up<ProBadge feature="ai-writing"/></button>
          <DropdownMenu v-if="kind === 'notes'">
            <DropdownMenuTrigger as-child><button type="button" class="cleanup-action cleanup-more" aria-label="More intelligent cleanup actions" :disabled="disabled || !text.trim() || connectivity.internetUnavailable" @pointerdown="capture"><ChevronDown :size="13" /></button></DropdownMenuTrigger>
            <DropdownMenuContent align="end" class="!w-44"><DropdownMenuItem @select="cleanup('points')">Turn into key points</DropdownMenuItem><DropdownMenuItem @select="cleanup('concise')">Make concise</DropdownMenuItem></DropdownMenuContent>
          </DropdownMenu>
        </template>
      </div>
    </div>
    <p v-if="connectivity.internetUnavailable" class="cleanup-feedback" role="status">Intelligent cleanup requires internet. You can keep editing offline.</p>
    <ContextMenuRoot @update:open="contextOpen = $event">
      <ContextMenuTrigger as-child><div class="cleanup-input-slot" @contextmenu.capture="capture"><slot /></div></ContextMenuTrigger>
      <ContextMenuPortal><ContextMenuContent class="cleanup-context-menu panel" :side-offset="4" :collision-padding="8" :prioritize-position="true" sticky="always" @pointerup.capture="($event.button !== 0) && $event.preventDefault()" :style="{ zIndex }" :inert="covered || undefined" :aria-hidden="covered ? true : undefined" @close-auto-focus.prevent>
        <ContextMenuItem :disabled="busy || disabled || !text.trim() || connectivity.internetUnavailable" @select="cleanup()"><Sparkles :size="14" />Intelligently clean {{ hasSelection ? 'selection' : kind }}<ProBadge feature="ai-writing"/></ContextMenuItem>
        <template v-if="kind === 'notes'"><ContextMenuItem :disabled="busy || disabled || !text.trim() || connectivity.internetUnavailable" @select="cleanup('points')">Turn into key points</ContextMenuItem><ContextMenuItem :disabled="busy || disabled || !text.trim() || connectivity.internetUnavailable" @select="cleanup('concise')">Make concise</ContextMenuItem></template>
        <ContextMenuItem v-if="undo && text === undo.after" @select="undoEdit">Undo cleanup</ContextMenuItem>
        <ContextMenuSeparator class="cleanup-menu-separator" />
        <ContextMenuItem :disabled="!hasSelection" @select="clipboard('copy')">Copy</ContextMenuItem><ContextMenuItem :disabled="!hasSelection || disabled" @select="clipboard('cut')">Cut</ContextMenuItem><ContextMenuItem :disabled="disabled" @select="clipboard('paste')">Paste</ContextMenuItem><ContextMenuItem @select="write(text, 0, text.length)">Select all</ContextMenuItem>
      </ContextMenuContent></ContextMenuPortal>
    </ContextMenuRoot>
    <div v-if="pending" class="cleanup-review" role="status"><div><b>Your draft changed while Lumen was preparing a suggestion.</b><p>Review the suggestion before replacing your current text.</p></div><pre>{{ pending.result }}</pre><div class="cleanup-review-actions"><button class="w-button" @click="pending = null">Keep my draft</button><button class="w-button" @click="apply(text, pending.result)"><Check :size="13" />Use suggestion</button></div></div>
    <Notice v-if="error" class="cleanup-feedback is-error" :message="error" /><p v-else-if="notice" class="cleanup-feedback" role="status">{{ notice }}</p>
  </div>
</template>

<style>
.text-cleanup-field{display:flex;flex-direction:column;gap:8px;min-width:0;min-height:0}
.cleanup-label-row{display:flex;align-items:center;justify-content:space-between;gap:8px;min-height:28px;color:var(--text-muted);font-size:11px;font-weight:500;flex-shrink:0}
.cleanup-tools{display:flex;align-items:center;gap:2px;flex-shrink:0}
.cleanup-action{display:inline-flex;align-items:center;justify-content:center;gap:5px;min-height:28px;padding:4px 7px;border:1px solid transparent;border-radius:6px;background:transparent;color:var(--text-muted);font:inherit;font-size:11px;cursor:pointer;transition:background 150ms,color 150ms}
.cleanup-action:hover:not(:disabled){background:var(--bg-hover);color:var(--text-primary)}.cleanup-action:focus-visible{outline:2px solid var(--accent);outline-offset:2px}.cleanup-action:disabled{opacity:.4;cursor:default}.cleanup-more{padding-inline:4px}
.cleanup-input-slot{display:flex;flex-direction:column;flex:1;min-height:0;min-width:0}.cleanup-input-slot textarea{width:100%;min-height:140px}
.cleanup-feedback{margin:0;font-size:10px;line-height:1.5;color:var(--text-muted)}.cleanup-feedback.is-error{color:#e7a896}
.cleanup-context-menu{min-width:200px;max-width:min(300px,calc(100vw - 24px));max-height:var(--reka-context-menu-content-available-height,calc(100dvh - 24px));overflow-y:auto;overscroll-behavior:contain;padding:5px;border:1px solid var(--border-glow);border-radius:var(--radius-menu);background:var(--overlay-surface);box-shadow:var(--shadow-menu);color:var(--text-primary)}
.cleanup-context-menu [role=menuitem]{display:flex;align-items:center;gap:8px;padding:7px 9px;border-radius:var(--radius-control);outline:none;font-size:12px;cursor:default}.cleanup-context-menu [data-highlighted]{background:var(--bg-hover)}.cleanup-context-menu [data-disabled]{opacity:.4;pointer-events:none}.cleanup-menu-separator{height:1px;background:var(--border-hair);margin:4px}
.cleanup-review{padding:12px;border:1px solid var(--border-glow);border-radius:8px;background:var(--surface-2);font-size:11px}.cleanup-review p{color:var(--text-muted);margin:4px 0}.cleanup-review pre{max-height:180px;overflow:auto;white-space:pre-wrap;font:inherit;padding-block:10px}.cleanup-review-actions{display:flex;gap:6px;justify-content:flex-end}
.cleanup-spinner{animation:cleanup-spin .9s linear infinite}@keyframes cleanup-spin{to{transform:rotate(360deg)}}
@media(prefers-reduced-motion:reduce){.cleanup-action{transition:none}.cleanup-spinner{animation:none}}
@media(pointer:coarse){.cleanup-context-menu [role=menuitem]{min-height:44px}}
</style>
