import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { toast } from 'vue-sonner';
import type { WorkspaceSettingsSnapshot } from '../../../shared/workspace-settings';
import { PictureError, prepareLogo, type PreparedLogo } from '@/lib/identity/pictures';
import { latestToast } from '@/lib/latest-toast';
import { SettingsError, settingsRequest } from '@/lib/settings-request';
import { subscribeWs } from '@/lib/ws';
import { useIdentityStore } from '@/stores/identity';
import { useWorkspaceBrandStore } from '@/stores/workspace-brand';
import { useConfirmation } from './useConfirmation';

const URL_ = '/api/settings/workspace', SAVED = 'settings-workspace-saved', logoToast = latestToast('settings-logo');
const OVERTAKEN = 'Workspace settings changed. Reload them before saving.';
const read = (signal?: AbortSignal) => settingsRequest<WorkspaceSettingsSnapshot>(URL_, { signal: signal ?? AbortSignal.timeout(10000) });
const write = (body: { revision: number; name: string; location: string; logo?: string }) =>
  settingsRequest<WorkspaceSettingsSnapshot>(URL_, { method: 'PATCH', body: JSON.stringify(body), signal: AbortSignal.timeout(15000) });

/** Saves only the logo. Someone else's new name is kept, and someone else's save in between is no reason to fail. */
async function writeLogo(logo: string) {
  for (let attempt = 0; ; attempt++) {
    const { workspace } = await read();
    try { return await write({ revision: workspace.revision, name: workspace.name, location: workspace.location, logo }); }
    catch (error) { if (!(error instanceof SettingsError && error.status === 409) || attempt === 2) throw error; }
  }
}

/** The church's details as the Overview page edits them. Name and location are a draft until they are saved.
 * A logo is saved the moment it is chosen, and can be undone. */
export function useWorkspaceProfile() {
  const identity = useIdentityStore(), brand = useWorkspaceBrandStore(), { confirmAction } = useConfirmation();
  const snapshot = ref<WorkspaceSettingsSnapshot | null>(null), loading = ref(false), saving = ref(false), error = ref(''), conflict = ref(false);
  const draft = reactive({ name: '', location: '' });
  /** A logo that was chosen but isn't saved yet. It is shown already. */
  const chosen = ref<PreparedLogo | null>(null), logoBusy = ref(false), logoError = ref('');
  let disposed = false, generation = 0, reading: AbortController | undefined, overtaken = false, missed = false;

  const saved = computed(() => snapshot.value?.workspace ?? null);
  const dirty = computed(() => !!saved.value && (draft.name !== saved.value.name || draft.location !== saved.value.location));
  const canManage = computed(() => !!identity.me?.isAdmin && snapshot.value?.access.canManageWorkspace === true);
  const valid = computed(() => !!draft.name.trim() && draft.name.trim().length <= 80 && draft.location.trim().length <= 120 && !/[\u0000-\u001f\u007f]/.test(draft.name + draft.location));
  /** Also while a logo that could not be saved waits for another try. */
  const unsaved = computed(() => dirty.value || !!chosen.value && !logoBusy.value);
  const idle = computed(() => !loading.value && !saving.value && !logoBusy.value && !dirty.value);
  const logo = computed(() => chosen.value?.data ?? saved.value?.logo ?? '');
  const tile = computed(() => chosen.value ? chosen.value.tile : logo.value ? brand.brand.tile : null);

  function restore() { overtaken = false; draft.name = saved.value?.name ?? ''; draft.location = saved.value?.location ?? ''; error.value = ''; conflict.value = false; }
  /** What the station says now. An unfinished draft stays as it is, and knows when it was overtaken. */
  function accept(value: WorkspaceSettingsSnapshot) {
    const before = saved.value, edited = dirty.value;
    if (before && value.workspace.revision < before.revision) return;
    snapshot.value = value;
    if (!edited) restore();
    else if (before && (before.name !== value.workspace.name || before.location !== value.workspace.location)) overtaken = true;
  }
  async function load() {
    reading?.abort(); const controller = new AbortController(); reading = controller;
    const token = ++generation, userId = identity.me?.id; if (!userId) return;
    const current = () => !disposed && token === generation && userId === identity.me?.id;
    loading.value = true; error.value = ''; conflict.value = false; saving.value = false;
    const timeout = setTimeout(() => controller.abort(), 10000);
    try { const value = await read(controller.signal); if (current()) { snapshot.value = value; restore(); } }
    catch (cause) { if (current()) error.value = controller.signal.aborted ? 'The station did not respond. Check the connection and try again.' : (cause as Error).message; }
    finally { clearTimeout(timeout); if (!disposed && token === generation) loading.value = false; }
  }
  async function reload() {
    if (saving.value || dirty.value && !await confirmAction({ title: 'Reload workspace settings?', description: 'Your unsaved changes will be replaced with the latest settings from this station.', confirmLabel: 'Reload settings', cancelLabel: 'Keep editing' })) return;
    await load();
  }
  /** Something was saved elsewhere, or reached the church's account. A page nobody is editing follows at once, any other when it's done. */
  async function follow() {
    if (!snapshot.value || !idle.value) { missed = true; return; }
    missed = false;
    const token = generation, value = await read().catch(() => null);
    if (!value || disposed || token !== generation) return;
    if (dirty.value) missed = true; else accept(value);
  }
  async function save() {
    if (!canManage.value || !valid.value || !dirty.value || saving.value || logoBusy.value || !saved.value) return;
    if (overtaken) { error.value = OVERTAKEN; conflict.value = true; return; }
    saving.value = true; error.value = ''; conflict.value = false;
    const token = generation, userId = identity.me?.id, current = () => !disposed && token === generation && userId === identity.me?.id;
    try {
      const value = await write({ revision: saved.value.revision, name: draft.name.trim(), location: draft.location.trim() });
      void brand.load();
      if (current()) { snapshot.value = value; restore(); toast.success('Workspace saved', { id: SAVED, description: 'Church details are up to date on this station.', duration: 3500 }); }
    } catch (cause) {
      if (!current()) return;
      error.value = (cause as Error).name === 'TimeoutError' ? 'The save could not be confirmed. Reload the latest settings before trying again.' : (cause as Error).message;
      conflict.value = cause instanceof SettingsError && cause.status === 409;
    } finally { if (!disposed && token === generation) saving.value = false; }
  }
  /** Shows a logo at once and saves it. After a failure it stays in view, ready to be tried again. */
  async function saveLogo(next: PreparedLogo, undoing = false) {
    if (logoBusy.value || saving.value) return;
    const token = generation, before = { data: saved.value?.logo ?? '', tile: brand.brand.tile }, here = () => !disposed && token === generation;
    logoBusy.value = true; logoError.value = ''; chosen.value = next;
    try {
      const value = await writeLogo(next.data);
      await brand.load();
      if (here()) { accept(value); chosen.value = null; }
      logoToast.success(undoing ? 'Logo restored' : !next.data ? 'Logo removed' : before.data ? 'Logo replaced' : 'Logo added', { duration: undoing ? 3500 : 12000,
        description: next.data ? 'It now shows across Lumen.' : 'Your church’s initials show instead.',
        action: undoing ? undefined : { label: 'Undo', onClick: () => { void saveLogo(before, true); } } });
    } catch (cause) {
      const words = `${next.data ? 'Your logo is not saved yet.' : 'Your logo is not removed yet.'} ${(cause as Error).name === 'TimeoutError' ? 'The station did not answer in time.' : (cause as Error).message}`;
      // Someone who has left Settings by now still hears of it, and can try again from there.
      if (here()) logoError.value = words;
      else logoToast.error(words, { duration: 12000, action: { label: 'Try again', onClick: () => { void saveLogo(next, undoing); } } });
    } finally { logoBusy.value = false; }
  }
  /** Uses a file someone picked or dropped. */
  async function chooseLogo(file: File) {
    if (!canManage.value || logoBusy.value || saving.value) return;
    const token = generation;
    logoBusy.value = true; logoError.value = ''; chosen.value = null;
    let logo: PreparedLogo | null = null;
    try { logo = await prepareLogo(file); }
    catch (cause) { if (!disposed && token === generation) logoError.value = cause instanceof PictureError ? cause.message : 'This picture could not be opened. Choose another logo.'; }
    finally { logoBusy.value = false; }
    if (logo && !disposed && token === generation) await saveLogo(logo);
  }
  const removeLogo = () => saveLogo({ data: '', tile: null });
  const retryLogo = () => { if (chosen.value) void saveLogo(chosen.value); };
  const dropLogo = () => { chosen.value = null; logoError.value = ''; };
  async function mayLeave() {
    if (saving.value) return false;
    if (!unsaved.value) return true;
    if (!await confirmAction({ title: 'Leave unsaved workspace changes?', description: 'Save your church details before leaving to keep these changes.', confirmLabel: 'Discard changes', cancelLabel: 'Keep editing' })) return false;
    restore(); dropLogo(); return true;
  }

  watch(() => identity.me?.id, (id, before) => {
    if (before) logoToast.dismiss(); // Its Undo belongs to whoever was signed in.
    generation++; reading?.abort(); toast.dismiss(SAVED); snapshot.value = null; restore(); dropLogo(); saving.value = false;
    if (id) void load();
  }, { immediate: true });
  watch(dirty, value => { if (value) toast.dismiss(SAVED); });
  watch(idle, value => { if (value && missed) void follow(); });
  const stop = subscribeWs(message => { if (message.t === 'workspace-updated') void follow(); });
  onBeforeUnmount(() => { disposed = true; generation++; reading?.abort(); stop(); });

  return reactive({ snapshot, saved, draft, logo, tile, chosen, loading, saving, error, conflict, dirty, unsaved, valid, canManage, logoBusy, logoError, restore, reload, save, chooseLogo, removeLogo, retryLogo, dropLogo, mayLeave });
}
export type WorkspaceProfile = ReturnType<typeof useWorkspaceProfile>;
