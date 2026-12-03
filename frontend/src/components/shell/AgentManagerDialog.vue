<script setup lang="ts">
import EmptyStateIcon from '@/components/empty-state/EmptyStateIcon.vue';
import { ref, useId, watch } from 'vue';
import { Cpu, Plus, Trash2, Copy, Check } from 'lucide-vue-next';
import { toast } from 'vue-sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { useAgentsStore } from '@/stores/agents';
import { useIdentityStore } from '@/stores/identity';
import { useConfirmation } from '@/composables/useConfirmation';

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ (e: 'update:open', v: boolean): void }>();

const agentsStore = useAgentsStore();
const nameId = useId();
const identity = useIdentityStore();
const { confirmAction } = useConfirmation();

watch(() => props.open, (open) => { if (open) void agentsStore.refresh(); });

// new-agent flow: name → token shown once
const newName = ref('');
const created = ref<{ agentId: string; token: string } | null>(null);
const copied = ref(false);

async function addAgent() {
  const name = newName.value.trim() || 'Capture Agent';
  try {
    created.value = await agentsStore.create(name);
    newName.value = '';
    await agentsStore.refresh();
  } catch (e) {
    toast.error(`Create failed: ${(e as Error).message}`);
  }
}
async function copyConfig() {
  if (!created.value) return;
  const cfg = `LUMEN_AGENT_ID=${created.value.agentId}\nLUMEN_AGENT_TOKEN=${created.value.token}`;
  try {
    await navigator.clipboard.writeText(cfg);
    copied.value = true;
    setTimeout(() => (copied.value = false), 1500);
  } catch {
    /* clipboard blocked */
  }
}
async function removeAgent(id: string) {
  const agent = agentsStore.agents.find(item => item.agentId === id);
  if (!agent || !identity.me?.isAdmin) return;
  const name = agent.name;
  if (!await confirmAction({
    title: 'Remove capture agent?',
    items: [{ name, description: 'Capture agent', kind: 'device' }],
    description: 'This agent and its capture sources will be removed from this station.',
    confirmLabel: 'Remove agent',
    tone: 'danger',
  })) return;
  if (!props.open || !identity.me?.isAdmin || !agentsStore.agents.some(item => item.agentId === id)) return;
  try {
    await agentsStore.remove(id);
  } catch (e) {
    toast.error(`Remove failed: ${(e as Error).message}`);
  }
}

function statusLabel(status: string) { return status === 'online' ? 'Online' : status === 'degraded' ? 'Needs attention' : 'Offline'; }
</script>

<template>
  <Dialog :open="open" @update:open="emit('update:open', $event)">
    <DialogContent layout="structured" class="capture-agents-dialog">
      <DialogHeader class="dialog-heading">
        <span class="dialog-heading-icon" aria-hidden="true"><Cpu :size="20" :stroke-width="1.6" /></span>
        <div class="dialog-heading-copy"><DialogTitle>Capture agents</DialogTitle><DialogDescription>Connect capture devices and manage their inputs for this station.</DialogDescription></div>
      </DialogHeader>
      <div class="dialog-body capture-agents-body">
        <section v-if="created" class="capture-agent-config" aria-label="New agent configuration">
          <div class="capture-agent-config-heading"><span class="capture-agent-created-mark" aria-hidden="true"><Check :size="15" /></span><div><h3>Agent created</h3><p>Copy this config now. It is shown once.</p></div></div>
          <pre class="capture-agent-config-code">LUMEN_AGENT_ID={{ created.agentId }}
LUMEN_AGENT_TOKEN={{ created.token }}</pre>
          <div class="capture-agent-config-actions">
            <button type="button" class="dialog-action dialog-action-primary" @click="copyConfig"><component :is="copied ? Check : Copy" :size="14" /><span role="status">{{ copied ? 'Copied' : 'Copy' }}</span></button>
            <button type="button" class="dialog-action dialog-action-quiet" @click="created = null">Done</button>
          </div>
        </section>

        <form class="capture-agent-create" @submit.prevent="addAgent">
          <label :for="nameId">Add a capture agent</label>
          <p>Give the device a name you will recognize in Studio.</p>
          <div class="capture-agent-create-fields"><input :id="nameId" v-model="newName" aria-label="Agent name" placeholder="Agent name (e.g. Stage Rack)" /><button type="submit" class="dialog-action"><Plus :size="14" />Add agent</button></div>
        </form>

        <section class="capture-agent-roster" aria-label="Registered capture agents">
          <div class="capture-agent-roster-heading"><h3>Registered agents <span>{{ agentsStore.agents.length }}</span></h3><span v-if="agentsStore.onlineCount" class="capture-agent-online-count"><span aria-hidden="true" />{{ agentsStore.onlineCount }} online</span></div>
          <ul v-if="agentsStore.agents.length" class="capture-agent-list">
            <li v-for="a in agentsStore.agents" :key="a.agentId" class="capture-agent-card">
              <div class="capture-agent-card-heading">
                <span class="capture-agent-device-icon" aria-hidden="true"><Cpu :size="18" :stroke-width="1.6" /></span>
                <div class="capture-agent-identity"><h4>{{ a.name }}</h4><div class="capture-agent-meta"><span class="capture-agent-status" :data-status="a.status"><span aria-hidden="true" />{{ statusLabel(a.status) }}</span><span aria-hidden="true">·</span><span>{{ a.inputs.length }} {{ a.inputs.length === 1 ? 'input' : 'inputs' }}</span></div></div>
                <button type="button" :aria-label="`Remove ${a.name}`" class="capture-agent-remove" @click="removeAgent(a.agentId)"><Trash2 :size="14" /></button>
              </div>
              <ul v-if="a.inputs.length" class="capture-agent-inputs" :aria-label="`${a.name} inputs`"><li v-for="i in a.inputs" :key="i.inputId"><span class="capture-agent-input-state" :data-state="i.state" aria-hidden="true" /><span class="capture-agent-input-label">{{ i.label }}</span><span class="capture-agent-input-signal">{{ i.signal }}</span></li></ul>
              <p v-else class="capture-agent-no-inputs">No inputs reported yet.</p>
            </li>
          </ul>
          <div v-else class="capture-agent-empty"><EmptyStateIcon subject="agents" /><h4>No agents yet</h4><p>Add an agent above, then run it on your capture device with the generated configuration. Its inputs will appear here.</p></div>
        </section>
      </div>
      <div class="dialog-actions"><span class="dialog-actions-note capture-agent-footer-note">Devices connect to this station.</span><button type="button" class="dialog-action" @click="emit('update:open', false)">Close manager</button></div>
    </DialogContent>
  </Dialog>
</template>

<style>
.capture-agents-dialog { width: 620px; }
.capture-agents-body { display: flex; flex-direction: column; gap: 24px; }
.capture-agent-create { padding: 16px; background: var(--surface-2); border: 1px solid var(--border-hair); border-radius: 10px; min-width: 0; }
.capture-agent-create > label { display: block; color: var(--text-primary); font-size: 12px; font-weight: 550; line-height: 1.4; }
.capture-agent-create > p { margin: 5px 0 13px; color: var(--text-muted); font-size: 11px; line-height: 1.55; }
.capture-agent-create-fields { display: flex; align-items: center; gap: 8px; min-width: 0; }
.capture-agent-create-fields input { flex: 1; width: 0; min-width: 0; min-height: 36px; padding: 8px 11px; border: 1px solid var(--border-glow); border-radius: 6px; background: var(--surface-1); color: var(--text-primary); font: inherit; font-size: 12px; line-height: 18px; }
.capture-agent-create-fields input::placeholder { color: var(--text-subtle); }
.capture-agent-create-fields input:focus-visible { outline: none; border-color: var(--field-focus-border); box-shadow: var(--field-focus-ring); }
.capture-agent-create-fields .dialog-action { flex-shrink: 0; }
.capture-agent-roster { display: grid; gap: 12px; min-width: 0; }
.capture-agent-roster-heading { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 16px; }
.capture-agent-roster-heading h3 { display: flex; align-items: center; gap: 7px; margin: 0 auto 0 0; color: var(--text-primary); font-size: 12px; font-weight: 550; }
.capture-agent-roster-heading h3 > span { color: var(--text-subtle); font-size: 11px; font-weight: 400; font-variant-numeric: tabular-nums; }
.capture-agent-online-count { display: inline-flex; align-items: center; gap: 6px; color: var(--status-ready, #a7d6bf); font-size: 10px; }
.capture-agent-online-count > span { width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.capture-agent-list { display: grid; gap: 10px; list-style: none; margin: 0; padding: 0; }
.capture-agent-card { padding: 14px; border: 1px solid var(--border-hair); border-radius: 9px; background: var(--surface-2); min-width: 0; }
.capture-agent-card-heading { display: flex; align-items: flex-start; gap: 10px; min-width: 0; }
.capture-agent-device-icon { display: grid; place-items: center; flex: 0 0 34px; height: 34px; border: 1px solid var(--border-hair); border-radius: 7px; background: var(--surface-1); color: var(--text-muted); }
.capture-agent-identity { flex: 1; min-width: 0; padding-top: 1px; }
.capture-agent-identity h4 { margin: 0; color: var(--text-primary); font-size: 12px; line-height: 1.5; font-weight: 500; overflow-wrap: anywhere; }
.capture-agent-meta { display: flex; align-items: center; flex-wrap: wrap; gap: 5px; margin-top: 4px; color: var(--text-muted); font-size: 10px; line-height: 1.5; }
.capture-agent-status { display: inline-flex; align-items: center; gap: 5px; }
.capture-agent-status > span, .capture-agent-input-state { width: 5px; height: 5px; flex: 0 0 5px; border-radius: 50%; background: var(--text-subtle); }
.capture-agent-status[data-status="online"] { color: var(--status-ready, #a7d6bf); }.capture-agent-status[data-status="online"] > span { background: currentColor; }
.capture-agent-status[data-status="degraded"] { color: var(--status-pending); }.capture-agent-status[data-status="degraded"] > span { background: currentColor; }
.capture-agent-remove { display: grid; place-items: center; flex: 0 0 30px; height: 30px; border: 1px solid transparent; border-radius: 6px; color: var(--text-muted); background: transparent; transition: color .15s, background .15s; }
.capture-agent-remove:hover { color: var(--status-live); background: var(--status-live-fill); }
.capture-agent-remove:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
.capture-agent-inputs { display: grid; gap: 0; list-style: none; padding: 10px 0 0; margin: 12px 0 0; border-top: 1px solid var(--border-hair); }
.capture-agent-inputs > li { display: flex; align-items: center; gap: 7px; min-width: 0; padding: 5px 0; color: var(--text-muted); font-size: 11px; line-height: 1.5; }
.capture-agent-input-label { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.capture-agent-input-state[data-state="streaming"] { background: var(--status-ready, #a7d6bf); }.capture-agent-input-state[data-state="no-signal"] { background: var(--status-pending); }.capture-agent-input-state[data-state="error"] { background: var(--status-live); }
.capture-agent-input-signal { color: var(--text-subtle); font-size: 9px; text-transform: uppercase; overflow-wrap: anywhere; max-width: 35%; }
.capture-agent-no-inputs { margin: 11px 0 0 44px; color: var(--text-subtle); font-size: 11px; line-height: 1.5; }
.capture-agent-empty { display: grid; justify-items: center; gap: 8px; padding: 28px 24px; border: 1px solid var(--border-hair); background: var(--surface-1); border-radius: 10px; text-align: center; }
.capture-agent-empty-icon { display: grid; place-items: center; width: 44px; height: 44px; margin-bottom: 4px; border: 1px solid var(--border-hair); border-radius: 11px; background: var(--surface-2); color: var(--text-muted); }
.capture-agent-empty h4 { margin: 0; font-size: 13px; font-weight: 500; color: var(--text-primary); }.capture-agent-empty p { margin: 0; max-width: 330px; color: var(--text-muted); font-size: 11px; line-height: 1.7; }
.capture-agent-config { padding: 16px; border: 1px solid var(--selection-border); border-radius: 10px; background: var(--selection-fill); min-width: 0; }
.capture-agent-config-heading { display: flex; align-items: flex-start; gap: 9px; }
.capture-agent-created-mark { display: grid; place-items: center; flex: 0 0 26px; height: 26px; border: 1px solid var(--selection-border); border-radius: 7px; color: var(--accent); }
.capture-agent-config-heading h3 { margin: 0; color: var(--text-primary); font-size: 12px; font-weight: 550; line-height: 1.5; }.capture-agent-config-heading p { margin: 4px 0 0; color: var(--text-muted); font-size: 11px; line-height: 1.55; }
.capture-agent-config-code { padding: 11px 12px; margin: 14px 0 12px; border: 1px solid var(--border-hair); border-radius: 7px; background: var(--surface-1); color: var(--text-primary); font: 11px/1.8 ui-monospace, SFMono-Regular, monospace; white-space: pre-wrap; overflow-wrap: anywhere; }
.capture-agent-config-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.capture-agent-footer-note { font-size: 11px; color: var(--text-subtle); }
@media (max-width: 440px) { .capture-agent-create-fields { flex-direction: column; align-items: stretch; }.capture-agent-create-fields input { width: 100%; }.capture-agent-create { padding: 13px; }.capture-agent-card { padding: 12px; }.capture-agent-footer-note { flex-basis: 100%; } }
@media (pointer: coarse) { .capture-agent-create-fields input { min-height: 44px; font-size: 16px; }.capture-agent-remove { flex-basis: 40px; height: 40px; } }
@media (prefers-reduced-motion: reduce) { .capture-agent-remove { transition: none; } }
</style>
