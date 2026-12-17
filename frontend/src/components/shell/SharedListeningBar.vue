<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { AudioLines, BookOpen, Music2, NotebookPen, ChevronDown, ChevronRight, CircleAlert, LoaderCircle, Square, X } from 'lucide-vue-next';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useCachedOverlay } from '@/composables/useCachedOverlay';
import { useSharedListeningStore } from '@/stores/shared-listening';
import { useContentStore } from '@/stores/content';
import { useEnginesStore } from '@/stores/engines';
import { useRouter } from 'vue-router';
import { useIdentityStore } from '@/stores/identity';
import { useNotesListeningStore } from '@/stores/notes-listening';
import { useWorshipStore } from '@/stores/worship';
import { Notice } from '@/components/ui/notice';

const content = useContentStore();
const engines = useEnginesStore(), router = useRouter();
const listening = useSharedListeningStore(), identity = useIdentityStore(), notes = useNotesListeningStore(), worship = useWorshipStore();
const open = ref(false);
const active = useCachedOverlay(() => { open.value = false; });
const canStop = computed(() => listening.session?.ownerId === identity.me?.id);
const pendingScripture = computed(() => Object.entries(worship.listening).find(([, value]) => value.starting && !value.session)?.[0]);
const pending = computed(() => !listening.session && (notes.starting || !!pendingScripture.value));
const visible = computed(() => !!(listening.session || listening.notice || pending.value));
const warning = computed(() => !!(listening.error || listening.notice));
const transitioning = computed(() => pending.value || ['starting', 'finishing'].includes(listening.session?.state ?? ''));
const channels = computed(() => (listening.session?.linkedChannels ?? []).map(link => ({ ...link, name: content.channels.find(channel => channel.id === link.channelId)?.name ?? (link.kind === 'lyrics' ? 'Lyrics' : link.kind === 'notes' ? 'Notes' : 'Scripture') })));
const label = computed(() => warning.value ? 'Listen needs attention' : pending.value || listening.session?.state === 'starting'
  ? 'Starting Lumen Listen' : listening.session?.state === 'finishing' ? 'Finishing transcript' : `Lumen Listen · ${channels.value.length} linked`);
const status = computed(() => warning.value ? 'Needs attention' : pending.value || listening.session?.state === 'starting' ? 'Connecting…' : listening.session?.state === 'finishing' ? 'Finishing…' : 'Listening');
function openChannel(channelId: string) {
  open.value = false;
  engines.focusChannel(channelId);
  if (router.currentRoute.value.path !== '/') void router.push('/');
}
watch(visible, value => { if (!value) open.value = false; });
function cancel() {
  if (notes.starting) void notes.stop(false);
  if (pendingScripture.value) void worship.stopListening(pendingScripture.value);
}
</script>

<template>
  <div v-if="active && visible" class="listening-status" :class="{ 'has-warning': warning }">
    <Popover v-model:open="open">
      <PopoverTrigger as-child>
        <button type="button" class="listening-status-trigger" :aria-label="label + ' — session controls'" :title="label">
          <CircleAlert v-if="warning" :size="14" /><LoaderCircle v-else-if="transitioning" :size="14" class="listening-spinner" /><AudioLines v-else :size="14" />
          <span>Lumen Listen</span><span v-if="channels.length && !warning && !transitioning" class="listening-count" aria-hidden="true">{{ channels.length }}</span><ChevronDown :size="12" class="listening-chevron" />
        </button>
      </PopoverTrigger>
      <PopoverContent side="bottom" align="start" :side-offset="8" :collision-padding="12" class="listening-session-popover">
        <section class="listening-session-content" aria-label="Lumen Listen session">
          <header class="listening-session-heading">
            <div>
              <h2>Lumen Listen</h2>
              <p class="listening-session-state" :class="{ 'has-warning': warning }" role="status">
                <CircleAlert v-if="warning" :size="12" /><LoaderCircle v-else-if="transitioning" :size="12" class="listening-spinner" /><span v-else class="listening-state-dot" />{{ status }}
              </p>
            </div>
            <button type="button" class="listening-close" aria-label="Close session controls" @click="open = false"><X :size="15" /></button>
          </header>
          <template v-if="listening.session">
            <div class="listening-channel-section">
              <h3>Linked channels <span>{{ channels.length }}</span></h3>
              <ul class="listening-channels" aria-label="Linked listening channels">
                <li v-for="channel in channels" :key="channel.channelId">
                  <button type="button" class="listening-channel" :aria-label="`Open ${channel.name} channel`" :title="`Manage listening in ${channel.name}`" @click="openChannel(channel.channelId)">
                    <span class="listening-channel-icon"><BookOpen v-if="channel.kind === 'scripture'" :size="16" /><Music2 v-else-if="channel.kind === 'lyrics'" :size="16" /><NotebookPen v-else :size="16" /></span>
                    <span class="listening-channel-copy"><span class="listening-channel-name">{{ channel.name }}</span><span class="listening-channel-mode" :class="{ 'is-automatic': channel.mode === 'automatic' }">{{ channel.mode === 'automatic' ? 'Auto publish' : 'Prepare only' }}</span></span>
                    <ChevronRight :size="14" class="listening-channel-arrow" />
                  </button>
                </li>
              </ul>
            </div>
            <Notice v-if="listening.error || listening.notice" class="listening-message" :tone="listening.error ? 'error' : 'warning'" :message="listening.error || listening.notice" />
            <footer class="listening-session-footer">
              <button v-if="canStop" type="button" class="listening-stop" :disabled="listening.busy || listening.session.state === 'finishing'" @click="listening.stop()" aria-label="Stop shared listening"><LoaderCircle v-if="listening.busy || listening.session.state === 'finishing'" :size="12" class="listening-spinner" /><Square v-else :size="11" />{{ listening.busy || listening.session.state === 'finishing' ? 'Finishing…' : 'Stop listening' }}</button>
              <p v-else class="listening-hint">Started by another operator</p>
            </footer>
          </template>
          <template v-else-if="pending"><p class="listening-hint">Connecting your microphone…</p><button type="button" class="listening-stop" @click="cancel" aria-label="Cancel shared listening start">Cancel</button></template>
          <template v-else><Notice class="listening-message" tone="warning" :message="listening.notice" /><button type="button" class="listening-stop" @click="listening.dismissError()">Dismiss</button></template>
        </section>
      </PopoverContent>
    </Popover>
  </div>
</template>

<style scoped>
.listening-status { flex-shrink: 0; min-width: 0; color: #a7d6bf; }
.listening-status-trigger { display: flex; align-items: center; gap: 7px; min-height: 30px; padding: 4px 8px; border: 1px solid #a7d6bf24; border-radius: 7px; background: #a7d6bf08; font-size: 11px; font-weight: 500; white-space: nowrap; transition: background .15s, border-color .15s; }
.listening-status-trigger:hover, .listening-status-trigger[data-state=open] { background: #a7d6bf12; border-color: #a7d6bf50; }
.listening-count { display: grid; place-items: center; min-width: 17px; height: 17px; padding: 0 4px; border-radius: 4px; background: #a7d6bf12; font-size: 10px; font-variant-numeric: tabular-nums; }
.listening-chevron { opacity: .6; }
.has-warning { color: var(--status-pending); }
.listening-spinner { animation: listening-spin 1.4s linear infinite; }
/* The popover is portaled: its shell needs an explicit global selector. All
   contents below retain this component's scoped styles. */
:global([data-slot="popover-content"].panel.listening-session-popover) { width: 304px; max-width: calc(100vw - 24px); max-height: var(--reka-popover-content-available-height, calc(100dvh - 24px)); overflow-y: auto; padding: 16px; border: 1px solid var(--border-glow); border-radius: 12px; background: var(--surface-2); box-shadow: var(--shadow-floating); font-size: 12px; line-height: 1.4; }
.listening-session-content { display: grid; gap: 16px; min-width: 0; }
.listening-session-heading { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; }
.listening-session-heading h2 { margin: 0; font-size: 14px; line-height: 20px; font-weight: 600; letter-spacing: -.015em; color: var(--text-primary); }
.listening-session-state { display: flex; align-items: center; gap: 6px; margin: 4px 0 0; font-size: 11px; color: #a7d6bf; }
.listening-session-state.has-warning { color: var(--status-pending); }
.listening-state-dot { width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.listening-close { display: grid; place-items: center; flex-shrink: 0; width: 28px; height: 28px; margin: -4px -4px 0 0; border: 0; border-radius: 6px; background: transparent; color: var(--text-muted); }
.listening-close:hover { color: var(--text-primary); background: var(--bg-hover); }
.listening-channel-section h3 { display: flex; align-items: center; gap: 6px; margin: 0 0 6px; color: var(--text-muted); font-size: 11px; font-weight: 500; }
.listening-channel-section h3 span { color: var(--text-subtle); font-variant-numeric: tabular-nums; }
.listening-channels { display: grid; gap: 2px; margin: 0 -6px; padding: 0; list-style: none; max-height: min(280px, 40vh); overflow-y: auto; }
.listening-channel { display: flex; align-items: center; gap: 10px; width: 100%; min-height: 52px; padding: 7px 6px; border: 0; border-radius: 7px; background: transparent; text-align: left; transition: background .15s; }
.listening-channel:hover { background: var(--bg-hover); }
.listening-channel-icon { display: grid; place-items: center; flex: 0 0 32px; height: 32px; border: 1px solid var(--border-hair); border-radius: 8px; background: var(--bg-hover); color: var(--text-muted); }
.listening-channel-copy { display: grid; gap: 2px; min-width: 0; flex: 1; }
.listening-channel-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-primary); font-size: 12px; font-weight: 500; }
.listening-channel-mode { color: var(--text-muted); font-size: 11px; }
.listening-channel-mode.is-automatic { color: var(--accent); }
.listening-channel-arrow { flex-shrink: 0; color: var(--text-subtle); }
.listening-channel:hover .listening-channel-arrow { color: var(--text-primary); }
.listening-session-footer { padding-top: 12px; border-top: 1px solid var(--border-hair); }
.listening-message { margin: 0; color: var(--status-pending); font-size: 12px; overflow-wrap: anywhere; }
.listening-hint { margin: 0; color: var(--text-muted); font-size: 11px; }
.listening-stop { display: flex; align-items: center; justify-content: center; gap: 7px; width: 100%; min-height: 32px; padding: 6px 10px; border: 1px solid var(--border-hair); border-radius: 6px; background: var(--bg-hover); color: var(--text-primary); font-size: 12px; font-weight: 500; }
.listening-stop:hover:enabled { color: var(--status-live); border-color: var(--status-live-border); background: var(--status-live-fill); }
.listening-stop:disabled { opacity: .5; cursor: default; }
.listening-status-trigger:focus-visible, .listening-close:focus-visible, .listening-channel:focus-visible, .listening-stop:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.listening-channel:focus-visible { outline-offset: -2px; }
@keyframes listening-spin { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) { .listening-spinner { animation: none; } }
@media (max-width: 600px) { .listening-status-trigger span, .listening-chevron { display: none; } .listening-status-trigger { width: 32px; justify-content: center; padding: 0; } }
</style>
