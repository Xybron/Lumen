import { computed, ref, shallowRef, watch } from 'vue';
import type { Workflow, WorkflowCommand, WorkflowInput, WorkflowNews, WorkflowState } from '../../../shared/workflows';
import { useIdentityStore } from '@/stores/identity';
import { startWs, subscribeWs, useConnection } from './ws';

/** The station's workflows and the one that is running, the same in every window. */
const news = shallowRef<WorkflowNews | null>(null), workflows = shallowRef<Workflow[]>([]);
const loaded = ref(false), error = ref(''), clock = ref(0);
/** Which of the station's saves `workflows` is as of. */
let read: { epoch: string; saved: number } | null = null;
let receivedAt = 0, started = false, pending: Promise<void> | null = null;

/** The station says no, with the reason. */
export class WorkflowError extends Error { constructor(readonly status: number, message: string) { super(message); } }
const UNREACHABLE = 'The station could not be reached.';
async function request<T>(path = '', method = 'GET', body?: unknown, keepalive = false): Promise<T> {
  const response = await fetch(`/api/workflows${path}`, { method, credentials: 'include', keepalive, ...(body !== undefined && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
    .catch(() => { throw new WorkflowError(0, UNREACHABLE); });
  const value = await response.json().catch(() => null);
  if (!response.ok || !value) throw new WorkflowError(response.status, value?.error || UNREACHABLE);
  return value;
}

function accept(value: WorkflowNews) {
  const old = news.value;
  if (old?.epoch === value.epoch && (old.revision > value.revision || old.revision === value.revision && old.serverNow > value.serverNow)) return;
  news.value = value; receivedAt = performance.now(); clock.value++;
}
const outdated = () => !!news.value && (read?.epoch !== news.value.epoch || read.saved < news.value.saved);
export function refreshWorkflows(): Promise<void> {
  if (!useIdentityStore().can('*', 'author')) return Promise.resolve();
  return pending ??= request<WorkflowState>().then(({ workflows: list, ...rest }) => {
    pending = null; workflows.value = list; read = { epoch: rest.epoch, saved: rest.saved }; loaded.value = true; error.value = ''; accept(rest);
    // Someone saved while this was on its way.
    if (outdated()) return refreshWorkflows();
  }).catch(cause => { error.value = (cause as Error).message; }).finally(() => { pending = null; });
}
/** This window's own change. When nobody else changed anything meanwhile, there is nothing to read again. */
function keep(saved: number, change: (list: Workflow[]) => Workflow[]) {
  workflows.value = change(workflows.value);
  if (read?.saved === saved - 1) read.saved = saved;
}

function start() {
  if (started) return; started = true; startWs();
  subscribeWs(message => {
    // Everyone who is signed in is told. For people without Studio access nothing of it is on any page.
    if (message.t !== 'workflow-state' || !useIdentityStore().can('*', 'author')) return;
    accept(message.payload);
    // The answer to this window's own save is on its way too, and has all that is new.
    if (outdated()) setTimeout(() => { if (outdated()) void refreshWorkflows(); }, 150);
  });
  watch(useConnection(), value => { if (value === 'online') void refreshWorkflows(); });
  watch(() => { const identity = useIdentityStore(); return identity.ready && identity.isAuthenticated && identity.can('*', 'author'); }, may => {
    if (may) void refreshWorkflows(); else { workflows.value = []; news.value = null; loaded.value = false; read = null; }
  }, { immediate: true });
  setInterval(() => { if (news.value?.run?.state === 'running') clock.value++; }, 200);
  // A computer that was asleep has a clock that stood still.
  setInterval(() => { if (news.value?.run) void refreshWorkflows(); }, 30_000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) void refreshWorkflows(); });
  window.addEventListener('pageshow', () => { void refreshWorkflows(); });
}

export const workflowNow = () => news.value ? news.value.serverNow + Math.max(0, performance.now() - receivedAt) : Date.now();
export function useWorkflows() {
  start();
  const command = async (body: WorkflowCommand) => accept(await request<WorkflowNews>('/run', 'POST', body));
  return {
    workflows, loaded, error, news, refresh: refreshWorkflows, run: computed(() => news.value?.run ?? null), now: computed(() => { clock.value; return workflowNow(); }),
    async start(id: string, card?: string) { accept(await request<WorkflowNews>(`/${encodeURIComponent(id)}/start`, 'POST', card ? { card } : {})); },
    /** Next says which step it is for: the workflow itself, or someone else, may just have moved on. */
    async command(type: WorkflowCommand['type']) {
      const run = news.value?.run;
      if (run) await command(type === 'next' ? { type, run: run.id, step: run.step } : { type, run: run.id });
    },
    async create(input: WorkflowInput) {
      const { workflow, saved } = await request<{ workflow: Workflow; saved: number }>('', 'POST', input);
      keep(saved, list => [...list.filter(({ id }) => id !== workflow.id), workflow]); return workflow;
    },
    /** `leaving`: the window closes and won't hear the answer. */
    async save({ id, rev, name, cards, lines }: Workflow, leaving = false) {
      const { workflow, saved } = await request<{ workflow: Workflow; saved: number }>(`/${encodeURIComponent(id)}`, 'PUT', { rev, name, cards, lines }, leaving);
      keep(saved, list => list.map(item => item.id === id ? workflow : item)); return workflow;
    },
    async remove(id: string) {
      const { saved } = await request<{ saved: number }>(`/${encodeURIComponent(id)}`, 'DELETE');
      keep(saved, list => list.filter(item => item.id !== id));
    },
  };
}
