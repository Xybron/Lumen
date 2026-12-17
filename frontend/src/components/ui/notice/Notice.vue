<script setup lang="ts">
import { computed, ref } from 'vue';
import { ChevronDownIcon, CircleCheckIcon, CopyIcon, InfoIcon, OctagonXIcon, TriangleAlertIcon } from 'lucide-vue-next';
import { toast } from 'vue-sonner';

/**
 * Lumen's one way to show a problem, warning or hint inside a page, panel or
 * dialog. Toasts (vue-sonner) are for passing results; a Notice stays beside
 * the thing it is about. `panel` is for a step that failed as a whole.
 */
const props = withDefaults(defineProps<{
  tone?: 'error' | 'warning' | 'info' | 'success';
  title?: string;
  message?: string;
  /** Technical text for support, hidden until the operator asks for it. */
  details?: string;
  layout?: 'inline' | 'panel';
}>(), { tone: 'error', layout: 'inline', title: '', message: '', details: '' });

const detailsOpen = ref(false);
const icon = computed(() => ({ error: OctagonXIcon, warning: TriangleAlertIcon, info: InfoIcon, success: CircleCheckIcon })[props.tone]);

async function copyDetails() {
  try { await navigator.clipboard.writeText(props.details); toast.success('Details copied'); }
  catch { toast.error('Copying is unavailable here. Select the text instead.'); }
}
</script>

<template>
  <div class="lumen-notice" :class="[`lumen-notice--${tone}`, `lumen-notice--${layout}`]" :role="tone === 'error' ? 'alert' : 'status'" data-slot="notice">
    <span class="lumen-notice-icon" aria-hidden="true"><component :is="icon" :size="layout === 'panel' ? 20 : 15" /></span>
    <div class="lumen-notice-body">
      <p v-if="title" class="lumen-notice-title">{{ title }}</p>
      <div v-if="message || $slots.default" class="lumen-notice-message"><slot>{{ message }}</slot></div>
      <div v-if="$slots.actions || details" class="lumen-notice-actions">
        <slot name="actions" />
        <button v-if="details" type="button" class="lumen-notice-link" :aria-expanded="detailsOpen" @click="detailsOpen = !detailsOpen">
          {{ detailsOpen ? 'Hide details' : 'Details' }}<ChevronDownIcon :size="12" :class="{ open: detailsOpen }" />
        </button>
      </div>
      <div v-if="details && detailsOpen" class="lumen-notice-details">
        <pre>{{ details }}</pre>
        <button type="button" class="lumen-notice-link" @click="copyDetails"><CopyIcon :size="12" />Copy details</button>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* Pages may keep their old error class on a Notice for spacing. The repeated
   class keeps those legacy rules from restyling the box itself. */
.lumen-notice.lumen-notice.lumen-notice { --notice: var(--status-live); display: flex; flex-direction: row; align-items: flex-start; gap: 10px; min-width: 0; padding: 10px 12px; border: 1px solid color-mix(in srgb, var(--notice) 28%, transparent); border-radius: 10px; background: color-mix(in srgb, var(--notice) 8%, transparent); color: var(--text-primary) !important; font-size: 12px; font-weight: 400; line-height: 1.55; text-align: left; white-space: normal; }
.lumen-notice.lumen-notice.lumen-notice--warning { --notice: var(--status-pending); }
.lumen-notice.lumen-notice.lumen-notice--success { --notice: var(--status-ready); }
.lumen-notice.lumen-notice.lumen-notice--info { --notice: var(--text-muted); border-color: var(--border-hair); background: color-mix(in srgb, var(--surface-3) 55%, transparent); }
.lumen-notice-icon { display: grid; flex-shrink: 0; place-items: center; margin-top: 1px; color: var(--notice); }
.lumen-notice-body { flex: 1; min-width: 0; }
.lumen-notice-title { margin: 0; font-weight: 600; color: var(--text-primary); }
.lumen-notice-message { margin: 0; color: color-mix(in srgb, var(--text-primary) 74%, transparent); overflow-wrap: anywhere; }
.lumen-notice-title + .lumen-notice-message { margin-top: 2px; }
.lumen-notice-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; margin-top: 8px; }
.lumen-notice-actions :slotted(button:not([data-slot=button])) { display: inline-flex; align-items: center; gap: 5px; padding: 0; border: 0; background: none; color: var(--text-primary); font-size: 11px; font-weight: 600; text-decoration: none; cursor: pointer; }
.lumen-notice-actions :slotted(button:not([data-slot=button]):hover) { text-decoration: underline; text-underline-offset: 3px; }
.lumen-notice-actions :slotted(button:disabled) { opacity: .5; cursor: default; }
.lumen-notice-link { display: inline-flex; align-items: center; gap: 4px; padding: 0; border: 0; background: none; color: var(--text-muted); font-size: 11px; font-weight: 500; cursor: pointer; }
.lumen-notice-link:hover { color: var(--text-primary); }
.lumen-notice-link:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; border-radius: 3px; }
.lumen-notice-link svg { transition: transform .15s ease; }
.lumen-notice-link svg.open { transform: rotate(180deg); }
.lumen-notice-details { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; margin-top: 8px; }
.lumen-notice-details pre { width: 100%; max-height: 132px; margin: 0; padding: 8px 10px; overflow: auto; border: 1px solid var(--border-hair); border-radius: 6px; background: #00000033; color: var(--text-muted); font: 10.5px/1.55 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; white-space: pre-wrap; word-break: break-all; }
.lumen-notice.lumen-notice.lumen-notice--panel { flex-direction: column; align-items: center; gap: 12px; padding: 28px 24px 24px; border-radius: 14px; text-align: center; }
.lumen-notice--panel .lumen-notice-icon { width: 44px; height: 44px; margin: 0; border: 1px solid color-mix(in srgb, var(--notice) 30%, transparent); border-radius: 50%; background: color-mix(in srgb, var(--notice) 14%, transparent); }
.lumen-notice--panel .lumen-notice-body { width: 100%; }
.lumen-notice--panel .lumen-notice-title { font-size: 15px; letter-spacing: -.01em; }
.lumen-notice--panel .lumen-notice-message { max-width: 54ch; margin: 4px auto 0; font-size: 12.5px; }
.lumen-notice--panel .lumen-notice-actions { justify-content: center; margin-top: 16px; }
.lumen-notice--panel .lumen-notice-details { align-items: center; text-align: left; }
@media (pointer: coarse) { .lumen-notice-link { min-height: 36px; } }
</style>
